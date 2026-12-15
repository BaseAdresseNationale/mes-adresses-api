import { generateKeyPairSync, KeyObject, sign } from 'crypto';

import {
  DELEGATION_AUDIENCE,
  DELEGATION_ISSUER,
  parseDelegationToken,
} from '@/lib/utils/delegation.utils';

const KID = 'test-key';

function base64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signJwt(
  privateKey: KeyObject,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'EdDSA', typ: 'JWT', kid: KID },
): string {
  const data = `${base64url(header)}.${base64url(payload)}`;
  const signature = sign(null, Buffer.from(data), privateKey);
  return `${data}.${signature.toString('base64url')}`;
}

// Test unitaire (pas de base de données) : vérification du JWT de délégation
describe('parseDelegationToken', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const otherKeyPair = generateKeyPairSync('ed25519');
  const now = Math.floor(Date.now() / 1000);

  const validPayload = {
    iss: DELEGATION_ISSUER,
    aud: DELEGATION_AUDIENCE,
    sub: 'proconnect-sub',
    email: 'agent@mairie.fr',
    commune: '64001',
    iat: now,
    exp: now + 300,
    jti: 'b6d4e5c2-0000-4000-8000-000000000000',
  };

  const bearer = (payload = validPayload, header?: Record<string, unknown>) =>
    `Bearer ${signJwt(privateKey, payload, header)}`;

  beforeEach(() => {
    process.env.MES_DONNEES_GEO_PUBLIC_KEYS = JSON.stringify({
      [KID]: publicKey.export({ type: 'spki', format: 'pem' }),
    });
  });

  afterAll(() => {
    delete process.env.MES_DONNEES_GEO_PUBLIC_KEYS;
  });

  it('accepte un jeton valide et retourne ses claims', () => {
    expect(parseDelegationToken(bearer())).toEqual(validPayload);
  });

  it('accepte un code commune corse', () => {
    expect(
      parseDelegationToken(bearer({ ...validPayload, commune: '2A004' }))
        ?.commune,
    ).toBe('2A004');
  });

  it('refuse un header absent, non Bearer ou un token BAL', () => {
    expect(parseDelegationToken(undefined)).toBeNull();
    expect(parseDelegationToken('Basic abc')).toBeNull();
    expect(parseDelegationToken('Bearer abcdefghij0123456789')).toBeNull();
  });

  it('refuse une signature altérée', () => {
    const token = bearer();
    const tampered =
      token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(parseDelegationToken(tampered)).toBeNull();
  });

  it('refuse un payload modifié après signature', () => {
    const [header, , signature] = bearer().slice('Bearer '.length).split('.');
    const forged = base64url({ ...validPayload, commune: '75056' });
    expect(
      parseDelegationToken(`Bearer ${header}.${forged}.${signature}`),
    ).toBeNull();
  });

  it('refuse un jeton signé par une autre clé', () => {
    const token = signJwt(otherKeyPair.privateKey, validPayload);
    expect(parseDelegationToken(`Bearer ${token}`)).toBeNull();
  });

  it('refuse un jeton expiré', () => {
    expect(
      parseDelegationToken(
        bearer({ ...validPayload, iat: now - 600, exp: now - 300 }),
      ),
    ).toBeNull();
  });

  it('tolère un léger décalage d’horloge', () => {
    expect(
      parseDelegationToken(
        bearer({ ...validPayload, iat: now - 310, exp: now - 10 }),
      ),
    ).not.toBeNull();
    expect(
      parseDelegationToken(
        bearer({ ...validPayload, iat: now + 10, exp: now + 310 }),
      ),
    ).not.toBeNull();
  });

  it('refuse un jeton émis dans le futur', () => {
    expect(
      parseDelegationToken(
        bearer({ ...validPayload, iat: now + 120, exp: now + 400 }),
      ),
    ).toBeNull();
  });

  it('refuse une durée de vie supérieure à 5 minutes', () => {
    expect(
      parseDelegationToken(bearer({ ...validPayload, exp: now + 301 })),
    ).toBeNull();
  });

  it('refuse un mauvais issuer ou audience', () => {
    expect(
      parseDelegationToken(bearer({ ...validPayload, iss: 'autre' })),
    ).toBeNull();
    expect(
      parseDelegationToken(bearer({ ...validPayload, aud: 'autre' })),
    ).toBeNull();
  });

  it('refuse un code commune invalide ou absent', () => {
    expect(
      parseDelegationToken(bearer({ ...validPayload, commune: '123' })),
    ).toBeNull();
    const { commune, ...withoutCommune } = validPayload;
    expect(commune).toBeDefined();
    expect(
      parseDelegationToken(bearer(withoutCommune as typeof validPayload)),
    ).toBeNull();
  });

  it('refuse un algorithme autre que EdDSA', () => {
    expect(
      parseDelegationToken(
        bearer(validPayload, { alg: 'HS256', typ: 'JWT', kid: KID }),
      ),
    ).toBeNull();
    const unsigned = `${base64url({ alg: 'none', kid: KID })}.${base64url(
      validPayload,
    )}.`;
    expect(parseDelegationToken(`Bearer ${unsigned}`)).toBeNull();
  });

  it('refuse un kid inconnu ou absent', () => {
    expect(
      parseDelegationToken(
        bearer(validPayload, { alg: 'EdDSA', typ: 'JWT', kid: 'inconnu' }),
      ),
    ).toBeNull();
    expect(
      parseDelegationToken(bearer(validPayload, { alg: 'EdDSA', typ: 'JWT' })),
    ).toBeNull();
  });

  it('refuse tout jeton si aucune clé publique n’est configurée', () => {
    const token = bearer();
    delete process.env.MES_DONNEES_GEO_PUBLIC_KEYS;
    expect(parseDelegationToken(token)).toBeNull();
  });

  it('accepte plusieurs clés (rotation)', () => {
    process.env.MES_DONNEES_GEO_PUBLIC_KEYS = JSON.stringify({
      [KID]: publicKey.export({ type: 'spki', format: 'pem' }),
      'new-key': otherKeyPair.publicKey.export({ type: 'spki', format: 'pem' }),
    });
    const token = signJwt(otherKeyPair.privateKey, validPayload, {
      alg: 'EdDSA',
      typ: 'JWT',
      kid: 'new-key',
    });
    expect(parseDelegationToken(`Bearer ${token}`)).not.toBeNull();
    expect(parseDelegationToken(bearer())).not.toBeNull();
  });

  it('refuse une clé publique qui n’est pas Ed25519', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.MES_DONNEES_GEO_PUBLIC_KEYS = JSON.stringify({
      [KID]: rsa.publicKey.export({ type: 'spki', format: 'pem' }),
    });
    expect(() => parseDelegationToken(bearer())).toThrow(/Ed25519/);
  });
});
