import type { DomainError, OrganizationId, Result } from '../../../../shared/kernel/index.js';

/**
 * De dónde sale el código TOTP vigente de una credencial (COD-4, ADR 0053).
 *
 * El puerto recibe una REFERENCIA (organización, credencial e instante), nunca el secreto: así quien
 * emite códigos puede vivir en otro proceso con su propio rol de base de datos, y la API deja de
 * descifrar semillas en el camino de uso diario. `Result` es para lo esperado (la credencial ya no
 * existe, el descifrado falla); si el proceso que genera no responde, el adaptador remoto devuelve
 * `CREDENTIAL.TOTP_GENERATOR_UNAVAILABLE` y la API falla cerrada: nunca genera el código por su cuenta.
 */
export interface TotpCodeSource {
  codeAt(input: {
    readonly organizationId: OrganizationId;
    readonly credentialId: string;
    readonly at: Date;
  }): Promise<Result<string, DomainError>>;
}
