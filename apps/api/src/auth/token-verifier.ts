import { createRemoteJWKSet, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from 'jose';
import type { AppConfig } from '../config/config.js';
import { Problem } from '../common/problem.js';

/** Identidad verificada que viene del token de Microsoft Entra ID. */
export interface VerifiedIdentity {
  /** Object ID del usuario en Entra ID: estable y único dentro del tenant. */
  oid: string;
  tenantId: string;
  email: string;
  name: string;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

/**
 * Verifica tokens de acceso emitidos por Microsoft Entra ID para la API de go-track.
 * Comprueba firma, emisor, audiencia, vigencia y que el tenant sea el de Go.
 */
export class EntraTokenVerifier implements TokenVerifier {
  private readonly issuer: string;
  private readonly keys: JWTVerifyGetKey;

  constructor(
    private readonly config: Pick<
      AppConfig,
      'ENTRA_TENANT_ID' | 'ENTRA_API_AUDIENCE' | 'ENTRA_ISSUER' | 'ENTRA_JWKS_URI'
    >,
    keys?: JWTVerifyGetKey,
  ) {
    const tenant = config.ENTRA_TENANT_ID;
    this.issuer = config.ENTRA_ISSUER ?? `https://login.microsoftonline.com/${tenant}/v2.0`;
    this.keys =
      keys ??
      createRemoteJWKSet(
        new URL(
          config.ENTRA_JWKS_URI ??
            `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
        ),
      );
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        issuer: this.issuer,
        audience: this.config.ENTRA_API_AUDIENCE,
        algorithms: ['RS256'],
        clockTolerance: 60,
      }));
    } catch {
      throw Problem.unauthorized();
    }

    const tenantId = stringClaim(payload, 'tid');
    if (tenantId !== this.config.ENTRA_TENANT_ID) {
      throw Problem.forbidden('foreign_tenant', 'Solo se aceptan cuentas del dominio de Go');
    }

    const oid = stringClaim(payload, 'oid');
    const email = (
      stringClaim(payload, 'preferred_username') ??
      stringClaim(payload, 'email') ??
      stringClaim(payload, 'upn')
    )?.toLowerCase();
    if (!oid || !email) throw Problem.unauthorized('El token no identifica al usuario');

    return { oid, tenantId, email, name: stringClaim(payload, 'name') ?? email };
  }
}

function stringClaim(payload: JWTPayload, name: string): string | undefined {
  const value = payload[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
