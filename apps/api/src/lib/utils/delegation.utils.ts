import { createPublicKey, KeyObject, verify } from 'crypto';

// JWT de délégation émis par mes-donnees-geo (MDG).
// MDG obtient les droits de l'agent auprès de l'Espace Opérateur, puis signe
// (Ed25519) un jeton court, valable pour une seule commune.
// L'API se contente de vérifier la signature et les claims.

export const DELEGATION_ISSUER = 'mes-donnees-geo';
export const DELEGATION_AUDIENCE = 'mes-adresses-api';
// Durée de vie maximale acceptée (exp - iat), en secondes
export const DELEGATION_MAX_TTL_SECONDS = 5 * 60;
// Tolérance de décalage d'horloge entre MDG et l'API, en secondes
export const DELEGATION_CLOCK_SKEW_SECONDS = 30;

const COMMUNE_REGEX = /^(\d{2}|2[AB])\d{3}$/;

export interface DelegationClaims {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  commune: string;
  iat: number;
  exp: number;
  jti?: string;
}

// Les clés publiques sont fournies en JSON { kid: pem } pour permettre la rotation
let cachedKeysSource: string | undefined;
let cachedKeys: Map<string, KeyObject> = new Map();

function getPublicKeys(): Map<string, KeyObject> {
  const source = process.env.MES_DONNEES_GEO_PUBLIC_KEYS;
  if (source === cachedKeysSource) {
    return cachedKeys;
  }

  const keys = new Map<string, KeyObject>();
  if (source) {
    const parsed: Record<string, string> = JSON.parse(source);
    for (const [kid, pem] of Object.entries(parsed)) {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType !== 'ed25519') {
        throw new Error(
          `MES_DONNEES_GEO_PUBLIC_KEYS : la clé "${kid}" n'est pas une clé Ed25519`,
        );
      }
      keys.set(kid, key);
    }
  }

  cachedKeysSource = source;
  cachedKeys = keys;
  return keys;
}

function decodeJson(segment: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(
      Buffer.from(segment, 'base64url').toString('utf8'),
    );
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

function isValidClaims(
  payload: Record<string, unknown>,
  now: number,
): payload is Record<string, unknown> & DelegationClaims {
  const { iss, aud, sub, commune, iat, exp } = payload;

  if (iss !== DELEGATION_ISSUER || aud !== DELEGATION_AUDIENCE) {
    return false;
  }

  if (typeof sub !== 'string' || sub.length === 0) {
    return false;
  }

  if (typeof commune !== 'string' || !COMMUNE_REGEX.test(commune)) {
    return false;
  }

  if (!Number.isInteger(iat) || !Number.isInteger(exp)) {
    return false;
  }

  const issuedAt = iat as number;
  const expiresAt = exp as number;

  return (
    expiresAt > issuedAt &&
    expiresAt - issuedAt <= DELEGATION_MAX_TTL_SECONDS &&
    issuedAt <= now + DELEGATION_CLOCK_SKEW_SECONDS &&
    expiresAt > now - DELEGATION_CLOCK_SKEW_SECONDS
  );
}

// Retourne les claims si le header Authorization contient un JWT de délégation
// valide, sinon null (absent, token BAL, signature ou claims invalides).
export function parseDelegationToken(
  authorization?: string,
): DelegationClaims | null {
  if (
    typeof authorization !== 'string' ||
    !authorization.startsWith('Bearer ')
  ) {
    return null;
  }

  const parts = authorization.slice('Bearer '.length).split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJson(encodedHeader);
  if (!header || header.alg !== 'EdDSA' || typeof header.kid !== 'string') {
    return null;
  }

  const publicKey = getPublicKeys().get(header.kid);
  if (!publicKey) {
    return null;
  }

  const signatureValid = verify(
    null,
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    publicKey,
    Buffer.from(encodedSignature, 'base64url'),
  );
  if (!signatureValid) {
    return null;
  }

  const payload = decodeJson(encodedPayload);
  const now = Math.floor(Date.now() / 1000);
  if (!payload || !isValidClaims(payload, now)) {
    return null;
  }

  return {
    iss: payload.iss,
    aud: payload.aud,
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    commune: payload.commune,
    iat: payload.iat,
    exp: payload.exp,
    jti: typeof payload.jti === 'string' ? payload.jti : undefined,
  };
}
