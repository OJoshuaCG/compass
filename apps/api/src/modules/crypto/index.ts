/** Fachada pública del módulo `crypto`. Solo lo exportado aquí puede importarse desde otros módulos. */
export { DataKeyResolver } from './application/data-key-resolver.js';
export { DekCache } from './application/dek-cache.js';
export type { CryptoPrimitives } from './application/ports/crypto-primitives.js';
export type { DataKeyRepository, DataKeyRecord } from './application/ports/data-key-repository.js';
export type { KeyManagementPort } from './application/ports/key-management-port.js';
export { SecretCipher } from './application/secret-cipher.js';
export type { BlindIndexValue } from './application/secret-cipher.js';
export type { BlindIndexPurpose } from './domain/blind-index.js';
export type { EncryptedSecret, SecretContext } from './domain/secret-context.js';
export { AwsKeyManagement } from './infrastructure/aws-key-management.js';
export { LocalKeyManagement } from './infrastructure/local-key-management.js';
export { NodeCryptoPrimitives } from './infrastructure/node-crypto-primitives.js';
export { PgDataKeyRepository } from './infrastructure/pg-data-key-repository.js';
export { ReadOnlyDataKeyRepository } from './infrastructure/read-only-data-key-repository.js';
export { sha256Hex } from './infrastructure/sha256.js';
export { PlatformEnvelope, PLATFORM_ENCRYPTION_CONTEXT } from './application/platform-envelope.js';
export type {
  GeneratedSigningKey,
  Jwk,
  SigningAlgorithm,
  SigningKeyGenerator,
  SigningKeyStore,
  StoredSigningKey,
} from './application/ports/signing-keys.js';
export {
  API_PROCESS_AUDIT_ACTOR,
  SigningKeyService,
  operatorAuditActor,
} from './application/signing-key-service.js';
export type { SigningKeySet } from './application/signing-key-service.js';
export { NodeSigningKeyGenerator } from './infrastructure/node-signing-key-generator.js';
export { PgSigningKeyStore } from './infrastructure/pg-signing-key-store.js';
export { NodeJwtSigner } from './infrastructure/node-jwt-signer.js';
export {
  parseSigningKeyArguments,
  SIGNING_KEY_USAGE,
} from './application/signing-key-arguments.js';
export type { SigningKeyCommand } from './application/signing-key-arguments.js';
export { SigningKeyCommandError } from './application/signing-key-command-error.js';
export {
  SigningKeyOperations,
  formatSigningKeyRecord,
} from './application/signing-key-operations.js';
export type { SigningKeyRecord } from './application/signing-key-operations.js';
export type { SigningKeySummary } from './application/signing-key-service.js';
