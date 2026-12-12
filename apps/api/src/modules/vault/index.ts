/** Fachada pública del módulo `vault`. */
export { ManageAccounts } from './application/manage-accounts.js';
export type {
  CreateAccountInput,
  ManageAccountsDeps,
  UpdateAccountInput,
} from './application/manage-accounts.js';
export {
  ManageShares,
  REVEAL_LOOKBACK_DAYS,
  ROTATION_TASK_DUE_DAYS,
} from './application/manage-shares.js';
export type { ManageSharesDeps } from './application/manage-shares.js';
export { GrantEmergencyAccess } from './application/grant-emergency-access.js';
export type {
  EmergencyAccessNoticeQueue,
  GrantEmergencyAccessDeps,
} from './application/grant-emergency-access.js';
export { ManageAccessRequests } from './application/manage-access-requests.js';
export type {
  AccessRequestNoticeQueue,
  ManageAccessRequestsDeps,
} from './application/manage-access-requests.js';
export { PgAccessRequestRepository } from './infrastructure/pg-access-request-repository.js';
export { ManageSavedViews } from './application/manage-saved-views.js';
export type {
  CreateSavedViewInput,
  ManageSavedViewsDeps,
} from './application/manage-saved-views.js';
export { ManageCredentials } from './application/manage-credentials.js';
export type {
  CreateCredentialInput,
  ManageCredentialsDeps,
} from './application/manage-credentials.js';
export { GetAccountHealth } from './application/get-account-health.js';
export type { GetAccountHealthDeps } from './application/get-account-health.js';
export { GetCredentialHealthSummary } from './application/get-credential-health-summary.js';
export { ListRotationTasks } from './application/list-rotation-tasks.js';
export type {
  ListRotationTasksQuery,
  RotationTasksPageView,
} from './application/list-rotation-tasks.js';
export type {
  RotationCompletion,
  RotationTaskCloser,
  RotationTaskReadQuery,
  RotationTaskReader,
} from './application/ports/rotation-task-store.js';
export { PgRotationTaskStore } from './infrastructure/pg-rotation-task-store.js';
export type { GetCredentialHealthSummaryDeps } from './application/get-credential-health-summary.js';
export { PgCredentialHealthReader } from './infrastructure/pg-credential-health-reader.js';
export { ImportCredentials } from './application/import-credentials.js';
export type {
  ImportCommitOutcome,
  ImportCredentialsDeps,
} from './application/import-credentials.js';
export { NotifyRevealLimitExceeded } from './application/notify-reveal-limit-exceeded.js';
export type {
  NotifyRevealLimitExceededDeps,
  RevealLimitNoticeDeliveries,
  RevealLimitNoticeEvent,
} from './application/notify-reveal-limit-exceeded.js';
export {
  REVEAL_LIMIT_NOTICE_EVENT_TYPE,
  REVEAL_LIMIT_NOTICE_HANDLER_KEY,
  revealLimitNoticeHandlerKey,
} from './domain/reveal-limit-notice.js';
export { NotifyPendingTotpUnconfirmed } from './application/notify-pending-totp-unconfirmed.js';
export type {
  NotifyPendingTotpUnconfirmedDeps,
  PendingTotpNoticeDeliveries,
  PendingTotpNoticeEvent,
} from './application/notify-pending-totp-unconfirmed.js';
export {
  EnqueuePendingTotpNotices,
  PENDING_TOTP_SWEEP_BATCH_SIZE,
  PENDING_TOTP_SWEEP_MIN_INTERVAL_MS,
} from './application/enqueue-pending-totp-notices.js';
export type {
  EnqueuePendingTotpNoticesDeps,
  PendingTotpSweepOptions,
  PendingTotpSweepSummary,
} from './application/enqueue-pending-totp-notices.js';
export type { PendingTotpNoticeStore } from './application/ports/pending-totp-notice-store.js';
export {
  PENDING_TOTP_NOTICE_AFTER_HOURS,
  PENDING_TOTP_NOTICE_AFTER_MS,
  PENDING_TOTP_NOTICE_EVENT_TYPE,
  PENDING_TOTP_NOTICE_HANDLER_KEY,
  pendingTotpNoticeHandlerKey,
} from './domain/pending-totp-notice.js';
export { PgPendingTotpNoticeStore } from './infrastructure/pg-pending-totp-notice-store.js';
export { ManageTotp } from './application/manage-totp.js';
export { GenerateTotpCode } from './application/generate-totp-code.js';
export { PgTotpSecretReader } from './infrastructure/pg-totp-secret-reader.js';
export { RemoteTotpCodeSource } from './infrastructure/remote-totp-code-source.js';
export { createTotpGeneratorListener } from './infrastructure/totp-generator-server.js';
export { listenOnPrivateSocket } from './infrastructure/totp-generator-socket.js';
export type {
  TotpGeneratorOutcome,
  TotpGeneratorServerDeps,
} from './infrastructure/totp-generator-server.js';
export type { EncryptedTotpSecret, TotpSecretReader } from './application/generate-totp-code.js';
export type { TotpCodeSource } from './application/ports/totp-code-source.js';
export { TOTP_SECRET_FIELD } from './domain/totp-secret-field.js';
export type {
  ExportedTotpSecret,
  IssuedTotpCode,
  ManageTotpDeps,
} from './application/manage-totp.js';
export type { TotpConfirmAttemptStore } from './application/ports/totp-confirm-attempt-store.js';
export { InMemoryTotpConfirmAttemptStore } from './infrastructure/in-memory-totp-confirm-attempt-store.js';
export type { TotpGenerator } from './application/ports/totp-generator.js';
export type { TotpRecord, TotpRepository } from './application/ports/totp-repository.js';
export { OtplibTotpGenerator } from './infrastructure/otplib-totp-generator.js';
export { ZxcvbnPasswordStrengthScorer } from './infrastructure/zxcvbn-password-strength-scorer.js';
export { PgTotpRepository } from './infrastructure/pg-totp-repository.js';
export { parseOtpauthUri } from './domain/otpauth-uri.js';
export type { ParsedOtpauthUri, TotpParameters } from './domain/otpauth-uri.js';
export type {
  CredentialRecord,
  CredentialRepository,
  PasswordVersionSummary,
} from './application/ports/credential-repository.js';
export type {
  AccountRecord,
  AccountRepository,
  AccountView,
  ExistingAccountKey,
  PlatformRecord,
} from './application/ports/account-repository.js';
export type {
  NewRotationTask,
  ShareRecord,
  ShareRepository,
  ShareView,
} from './application/ports/share-repository.js';
export { canGrant, levelSatisfies } from './domain/share-level.js';
export { PgAccountRepository } from './infrastructure/pg-account-repository.js';
export { PgSavedViewRepository } from './infrastructure/pg-saved-view-repository.js';
export { PgVaultCredentialRepository } from './infrastructure/pg-credential-repository.js';
export { PgOffboardingAccountStore } from './infrastructure/pg-offboarding-account-store.js';
export { PgOffboardingAccessCleanup } from './infrastructure/pg-offboarding-access-cleanup.js';
export { PgOffboardingRotationStore } from './infrastructure/pg-offboarding-rotation-store.js';
export { PgShareRepository } from './infrastructure/pg-share-repository.js';
