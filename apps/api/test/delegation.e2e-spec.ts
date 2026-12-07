import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';

import {
  StatusBaseLocalEnum,
  StatusSyncEnum,
} from '@/shared/entities/base_locale.entity';
import { BaseLocaleModule } from '@/modules/base_locale/base_locale.module';

import {
  createBal,
  createNumero,
  createToponyme,
  createVoie,
  deleteRepositories,
  getTypeORMModule,
  getTypeormRepository,
  initTypeormRepository,
  signTestDelegation,
  startPostgresContainer,
  stopPostgresContainer,
} from './typeorm.utils';

const ADMIN_TOKEN = 'admin-token-test';
process.env.ADMIN_TOKEN = ADMIN_TOKEN;

const COMMUNE = '91400';
const OTHER_COMMUNE = '08053';

type Fixtures = {
  balId: string;
  voieId: string;
  toponymeId: string;
  numeroId: string;
};

type ProtectedRoute = {
  name: string;
  method: 'get' | 'post' | 'put' | 'delete';
  url: (f: Fixtures) => string;
  body?: Record<string, unknown>;
  okStatus: number;
};

// Échantillon de routes protégées par AdminGuard, sur chaque type d'objet
// (BAL, voie, toponyme, numéro) et sur la publication
const PROTECTED_ROUTES: ProtectedRoute[] = [
  {
    name: 'PUT /bases-locales/:id',
    method: 'put',
    url: (f) => `/bases-locales/${f.balId}`,
    body: { nom: 'BAL modifiée' },
    okStatus: 200,
  },
  {
    name: 'GET /bases-locales/:id/voies/metas',
    method: 'get',
    url: (f) => `/bases-locales/${f.balId}/voies/metas`,
    okStatus: 200,
  },
  {
    name: 'POST /bases-locales/:id/voies',
    method: 'post',
    url: (f) => `/bases-locales/${f.balId}/voies`,
    body: { nom: 'rue neuve' },
    okStatus: 201,
  },
  {
    name: 'POST /bases-locales/:id/toponymes',
    method: 'post',
    url: (f) => `/bases-locales/${f.balId}/toponymes`,
    body: { nom: 'lieu-dit neuf' },
    okStatus: 201,
  },
  {
    name: 'PUT /voies/:id',
    method: 'put',
    url: (f) => `/voies/${f.voieId}`,
    body: { nom: 'rue modifiée' },
    okStatus: 200,
  },
  {
    name: 'PUT /toponymes/:id',
    method: 'put',
    url: (f) => `/toponymes/${f.toponymeId}`,
    body: { nom: 'lieu-dit modifié' },
    okStatus: 200,
  },
  {
    name: 'PUT /numeros/:id',
    method: 'put',
    url: (f) => `/numeros/${f.numeroId}`,
    body: { numero: 100 },
    okStatus: 200,
  },
  {
    name: 'POST /bases-locales/:id/sync/pause',
    method: 'post',
    url: (f) => `/bases-locales/${f.balId}/sync/pause`,
    okStatus: 200,
  },
  {
    name: 'DELETE /bases-locales/:id',
    method: 'delete',
    url: (f) => `/bases-locales/${f.balId}`,
    okStatus: 204,
  },
];

function expiredDelegation(commune: string) {
  const now = Math.floor(Date.now() / 1000);
  return signTestDelegation(commune, { iat: now - 600, exp: now - 300 });
}

// Payload d'une autre commune avec la signature d'un jeton valide
function swappedPayloadDelegation(commune: string, otherCommune: string) {
  const [header, , signature] = signTestDelegation(commune).split('.');
  const [, payload] = signTestDelegation(otherCommune).split('.');
  return `${header}.${payload}.${signature}`;
}

describe('DELEGATION (JWT mes-donnees-geo)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    await startPostgresContainer();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [getTypeORMModule(), BaseLocaleModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
    initTypeormRepository(app);
  });

  afterEach(async () => {
    await deleteRepositories();
  });

  afterAll(async () => {
    await stopPostgresContainer();
    await app.close();
  });

  async function createFixtures(): Promise<Fixtures> {
    const balId = await createBal({
      nom: 'bal',
      commune: COMMUNE,
      status: StatusBaseLocalEnum.PUBLISHED,
      sync: {
        status: StatusSyncEnum.SYNCED,
        isPaused: false,
        lastUploadedRevisionId: 'revision-id',
      } as any,
    });
    const voieId = await createVoie(balId, { nom: 'rue de la paix' });
    const toponymeId = await createToponyme(balId, { nom: 'lieu-dit' });
    const numeroId = await createNumero(balId, voieId, { numero: 1 });
    return { balId, voieId, toponymeId, numeroId };
  }

  async function call(route: ProtectedRoute, authorization?: string) {
    const fixtures = await createFixtures();
    let req = request(app.getHttpServer())[route.method](route.url(fixtures));
    if (authorization) {
      req = req.set('authorization', authorization);
    }
    if (route.body) {
      req = req.send(route.body);
    }
    return req;
  }

  describe.each(PROTECTED_ROUTES)('$name', (route) => {
    it('OK with a delegation for the BAL commune', async () => {
      const response = await call(
        route,
        `Bearer ${signTestDelegation(COMMUNE)}`,
      );
      expect(response.status).toBe(route.okStatus);
    });

    it('OK with ADMIN_TOKEN', async () => {
      const response = await call(route, `Bearer ${ADMIN_TOKEN}`);
      expect(response.status).toBe(route.okStatus);
    });

    it('403 without authorization header', async () => {
      const response = await call(route);
      expect(response.status).toBe(403);
    });

    it('403 with a delegation for another commune', async () => {
      const response = await call(
        route,
        `Bearer ${signTestDelegation(OTHER_COMMUNE)}`,
      );
      expect(response.status).toBe(403);
    });

    it('403 with an expired delegation', async () => {
      const response = await call(
        route,
        `Bearer ${expiredDelegation(COMMUNE)}`,
      );
      expect(response.status).toBe(403);
    });

    it('403 with a tampered delegation payload', async () => {
      const response = await call(
        route,
        `Bearer ${swappedPayloadDelegation(OTHER_COMMUNE, COMMUNE)}`,
      );
      expect(response.status).toBe(403);
    });

    it('403 with a wrong admin token', async () => {
      const response = await call(route, 'Bearer not-the-admin-token');
      expect(response.status).toBe(403);
    });
  });

  describe('POST /bases-locales/:id/sync/exec', () => {
    it('403 with a delegation for another commune', async () => {
      const { balId } = await createFixtures();
      await request(app.getHttpServer())
        .post(`/bases-locales/${balId}/sync/exec`)
        .set('authorization', `Bearer ${signTestDelegation(OTHER_COMMUNE)}`)
        .expect(403);
    });
  });

  describe('Comments visibility', () => {
    async function getNumeros(authorization?: string) {
      const balId = await createBal({ nom: 'bal', commune: COMMUNE });
      const voieId = await createVoie(balId, { nom: 'rue de la paix' });
      await createNumero(balId, voieId, { numero: 1, comment: 'coucou' });
      let req = request(app.getHttpServer()).get(`/voies/${voieId}/numeros`);
      if (authorization) {
        req = req.set('authorization', authorization);
      }
      const response = await req.expect(200);
      return response.body[0].comment;
    }

    it('visible with a delegation for the BAL commune', async () => {
      expect(await getNumeros(`Bearer ${signTestDelegation(COMMUNE)}`)).toBe(
        'coucou',
      );
    });

    it('hidden with a delegation for another commune', async () => {
      expect(
        await getNumeros(`Bearer ${signTestDelegation(OTHER_COMMUNE)}`),
      ).toBeNull();
    });

    it('hidden without authorization header', async () => {
      expect(await getNumeros()).toBeNull();
    });
  });

  describe('Removed token routes', () => {
    it.each([
      ['post', '/bases-locales/create-demo'],
      ['put', '/bases-locales/:id/transform-to-draft'],
      ['post', '/bases-locales/recovery'],
      ['post', '/bases-locales/recovery/commune'],
      ['get', '/bases-locales/:id/some-token/recovery'],
      ['post', '/bases-locales/:id/token/renew'],
    ])('%s %s returns 404', async (method, path) => {
      const balId = await createBal({ nom: 'bal', commune: COMMUNE });
      await request(app.getHttpServer())
        [method](path.replace(':id', balId))
        .set('authorization', `Bearer ${ADMIN_TOKEN}`)
        .expect(404);
    });

    it('token and emails are not exposed', async () => {
      const balId = await createBal({ nom: 'bal', commune: COMMUNE });
      const response = await request(app.getHttpServer())
        .get(`/bases-locales/${balId}`)
        .set('authorization', `Bearer ${signTestDelegation(COMMUNE)}`)
        .expect(200);
      expect(response.body).not.toHaveProperty('token');
      expect(response.body).not.toHaveProperty('emails');
      expect(
        await getTypeormRepository().bals.findOneBy({ id: balId }),
      ).not.toHaveProperty('token');
    });
  });
});
