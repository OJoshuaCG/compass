import { ErrorCode } from '@iam/contracts';

/**
 * Estado HTTP de cada código del catálogo. El tipo exige una entrada por código: agregar un código
 * nuevo al catálogo sin decidir su estado deja de compilar (antes caía en silencio en 500).
 */
const STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
  [ErrorCode.AUTHZ_SESSION]: 401,
  // El recurso de otra organización se responde como inexistente (404): no se revela que existe.
  [ErrorCode.AUTHZ_TENANT]: 404,
  [ErrorCode.AUTHZ_PERMISSION]: 403,
  [ErrorCode.AUTHZ_HIERARCHY_NOT_IN_SUBTREE]: 403,
  [ErrorCode.AUTHZ_SHARE]: 403,
  [ErrorCode.AUTHZ_REAUTH_REQUIRED]: 403,
  [ErrorCode.AUTHZ_CREATION_NOT_ALLOWED]: 403,
  [ErrorCode.AUTHZ_ROLE_ESCALATION]: 403,
  [ErrorCode.AUTH_INVALID_CREDENTIALS]: 401,
  [ErrorCode.AUTH_MFA_INVALID]: 401,
  [ErrorCode.AUTH_MFA_REQUIRED]: 403,
  [ErrorCode.AUTH_ENROLLMENT_REQUIRED]: 403,
  [ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED]: 403,
  [ErrorCode.PASSWORD_REUSED]: 422,
  [ErrorCode.USER_ROOT_PROTECTED]: 403,
  [ErrorCode.USER_INVALID_STATE]: 409,
  [ErrorCode.USER_HAS_REPORTS]: 409,
  [ErrorCode.USER_MANAGER_RANK_INVALID]: 422,
  [ErrorCode.USER_LAST_ADMINISTRATOR]: 409,
  [ErrorCode.USER_RANK_REASON_REQUIRED]: 422,
  [ErrorCode.PASSWORD_WEAK]: 422,
  [ErrorCode.PASSWORD_TOO_SHORT]: 422,
  [ErrorCode.PASSWORD_TOO_LONG]: 422,
  [ErrorCode.PASSWORD_CONTAINS_PERSONAL_DATA]: 422,
  [ErrorCode.INVITATION_INVALID]: 404,
  [ErrorCode.INVITATION_CONFLICT]: 409,
  [ErrorCode.ROLE_NAME_TAKEN]: 409,
  [ErrorCode.ROLE_SYSTEM_PROTECTED]: 403,
  [ErrorCode.ACCOUNT_PLATFORM_INVALID]: 422,
  [ErrorCode.ACCOUNT_GROUP_INVALID]: 422,
  [ErrorCode.ACCOUNT_ARCHIVED]: 409,
  [ErrorCode.SHARE_ALREADY_EXISTS]: 409,
  [ErrorCode.SHARE_GRANTEE_INVALID]: 422,
  [ErrorCode.SHARE_EXPIRY_INVALID]: 422,
  [ErrorCode.ACCESS_REQUEST_NOT_PENDING]: 409,
  [ErrorCode.ACCESS_REQUEST_ALREADY_PENDING]: 409,
  [ErrorCode.ACCESS_REQUEST_ALREADY_HAS_ACCESS]: 409,
  [ErrorCode.ACCESS_REQUEST_SELF_DECISION]: 403,
  [ErrorCode.INBOUND_SOURCE_ADDRESS_TAKEN]: 409,
  [ErrorCode.INBOUND_VIEW_NAME_TAKEN]: 409,
  [ErrorCode.INBOUND_TEMPLATE_INVALID]: 422,
  [ErrorCode.INBOUND_ACCOUNT_INVALID]: 422,
  [ErrorCode.INBOUND_RECIPIENT_NOT_ALLOWED]: 422,
  [ErrorCode.INBOUND_MAIL_NOT_DELETABLE]: 422,
  [ErrorCode.INBOUND_MAIL_NOT_PREVIEWABLE]: 422,
  [ErrorCode.INTEGRATIONS_CHANNEL_ALREADY_ACTIVE]: 409,
  [ErrorCode.INTEGRATIONS_ARCHIVED]: 409,
  [ErrorCode.INTEGRATIONS_NOT_CONFIGURED]: 409,
  [ErrorCode.INTEGRATIONS_ALERT_CHANNEL_REQUIRED]: 422,
  [ErrorCode.INTEGRATIONS_SECURITY_CHANNEL_MISSING]: 409,
  [ErrorCode.INTEGRATIONS_TEST_NOT_SUPPORTED]: 409,
  [ErrorCode.CREDENTIAL_REASON_INVALID]: 422,
  [ErrorCode.CREDENTIAL_REVEAL_LIMIT]: 429,
  [ErrorCode.CREDENTIAL_VERSION_ALREADY_CURRENT]: 409,
  [ErrorCode.CREDENTIAL_IMPORT_FILE_TOO_LARGE]: 422,
  [ErrorCode.CREDENTIAL_IMPORT_TOO_MANY_ROWS]: 422,
  [ErrorCode.CREDENTIAL_IMPORT_EMPTY]: 422,
  [ErrorCode.CREDENTIAL_IMPORT_MALFORMED]: 422,
  [ErrorCode.CREDENTIAL_IMPORT_HEADER_INVALID]: 422,
  [ErrorCode.CREDENTIAL_TOTP_URI_INVALID]: 422,
  [ErrorCode.CREDENTIAL_TOTP_STATE_INVALID]: 409,
  [ErrorCode.CREDENTIAL_TOTP_CODE_INVALID]: 422,
  [ErrorCode.CREDENTIAL_TOTP_CODE_LIMIT]: 429,
  [ErrorCode.CREDENTIAL_TOTP_GENERATOR_UNAVAILABLE]: 503,
  [ErrorCode.CREDENTIAL_TOTP_CONFIRM_LOCKED]: 429,
  [ErrorCode.CREDENTIAL_TOTP_NOT_LOCKED]: 409,
  [ErrorCode.CREDENTIAL_TOTP_UNLOCK_SELF]: 403,
  [ErrorCode.IDEMPOTENCY_KEY_REQUIRED]: 422,
  [ErrorCode.IDEMPOTENCY_KEY_REUSED]: 422,
  [ErrorCode.IDEMPOTENCY_IN_PROGRESS]: 409,
  [ErrorCode.ROOT_TRANSFER_TARGET_NOT_ELIGIBLE]: 422,
  [ErrorCode.ROOT_TRANSFER_ALREADY_OPEN]: 409,
  [ErrorCode.ROOT_TRANSFER_NOT_FOUND]: 404,
  [ErrorCode.ROOT_TRANSFER_EXPIRED]: 409,
  [ErrorCode.GROUP_NOT_FOUND]: 404,
  [ErrorCode.GROUP_NAME_TAKEN]: 409,
  [ErrorCode.GROUP_MEMBER_INVALID]: 422,
  [ErrorCode.GROUP_MEMBER_EXISTS]: 409,
  [ErrorCode.GROUP_LAST_MANAGER]: 409,
  [ErrorCode.SAVED_VIEW_NOT_FOUND]: 404,
  [ErrorCode.SAVED_VIEW_NAME_TAKEN]: 409,
  [ErrorCode.SAVED_VIEW_LIMIT_REACHED]: 422,
  [ErrorCode.VALIDATION_FAILED]: 422,
  [ErrorCode.CONFLICT_VERSION]: 409,
  [ErrorCode.NOT_FOUND]: 404,
  [ErrorCode.RATE_LIMITED]: 429,
  [ErrorCode.INTERNAL]: 500,
  [ErrorCode.FEDERATION_CLIENT_ID_CONFLICT]: 409,
  [ErrorCode.FEDERATION_CLIENT_DISABLED]: 409,
  [ErrorCode.CRYPTO_DECRYPT_FAILED]: 500,
  [ErrorCode.CRYPTO_KMS_UNAVAILABLE]: 503,
  [ErrorCode.CRYPTO_UNKNOWN_DEK_VERSION]: 500,
  [ErrorCode.CRYPTO_LAST_SIGNING_KEY]: 409,
  [ErrorCode.AUDIT_METADATA_FIELD_NOT_ALLOWED]: 500,
  [ErrorCode.AUDIT_CHAIN_BROKEN]: 500,
  [ErrorCode.AUDIT_REASON_CODE_REQUIRED]: 500,
  // Falla cerrada (ADR 0023): la acción no se ejecutó porque no se pudo auditar a tiempo.
  [ErrorCode.AUDIT_LOCK_TIMEOUT]: 503,
};

export const statusFor = (code: ErrorCode): number => STATUS_BY_CODE[code];

/**
 * Código que se muestra al cliente. Los 5xx internos (salvo la caída del KMS, el tiempo de espera de la
 * auditoría y el generador de códigos TOTP caído, que la UI sabe explicar y que invitan a reintentar) se ocultan tras `INTERNAL` y el aislamiento entre organizaciones se oculta tras `NOT_FOUND`.
 */
export function externalCode(code: ErrorCode, status: number): ErrorCode {
  if (code === ErrorCode.AUTHZ_TENANT) return ErrorCode.NOT_FOUND;
  if (
    status >= 500 &&
    code !== ErrorCode.CRYPTO_KMS_UNAVAILABLE &&
    code !== ErrorCode.AUDIT_LOCK_TIMEOUT &&
    code !== ErrorCode.CREDENTIAL_TOTP_GENERATOR_UNAVAILABLE
  ) {
    return ErrorCode.INTERNAL;
  }
  return code;
}
