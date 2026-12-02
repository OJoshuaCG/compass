/** Fachada pública del módulo `maintenance` (trabajos de fondo, ADR 0038). */
export { PurgeExpiredEphemeral } from './application/purge-expired-ephemeral.js';
export type { PurgeSummary } from './application/purge-expired-ephemeral.js';
export type {
  ArchivedSourcePollStateStore,
  ExpiredEphemeralStore,
  OrganizationLister,
  OutboxRetentionStore,
  ReplacedPasswordSecretStore,
  ReplacedTotpSecretStore,
} from './application/ports/purge-ports.js';
export { PgExpiredEphemeralStore } from './infrastructure/pg-expired-ephemeral-store.js';
export { PgArchivedSourcePollStateStore } from './infrastructure/pg-archived-source-poll-state-store.js';
export { PgOutboxRetentionStore } from './infrastructure/pg-outbox-retention-store.js';
export { PgReplacedPasswordSecretStore } from './infrastructure/pg-replaced-password-secret-store.js';
export { PgReplacedTotpSecretStore } from './infrastructure/pg-replaced-totp-secret-store.js';
export { PgOrganizationLister } from './infrastructure/pg-organization-lister.js';
export { ReencryptSecrets } from './application/reencrypt-secrets.js';
export type {
  ReencryptionOrganizationReport,
  ReencryptionSummary,
} from './application/reencrypt-secrets.js';
export type {
  ReencryptionBatchResult,
  SecretReencryptor,
} from './application/ports/reencryption-ports.js';
export { RotateDataKey } from './application/rotate-data-key.js';
export type { DataKeyRotation, RotationReason } from './application/rotate-data-key.js';
export { SyncSystemRoles } from './application/sync-system-roles.js';
export type { SyncSystemRolesSummary } from './application/sync-system-roles.js';
export type { StoredSystemRole, SystemRoleStore } from './application/ports/system-role-ports.js';
export { PgSystemRoleStore } from './infrastructure/pg-system-role-store.js';
export { CheckQuarantinedEvents } from './application/check-quarantined-events.js';
export type { QuarantineCheckSummary } from './application/check-quarantined-events.js';
export type {
  QuarantineAlertHistory,
  QuarantineAlerter,
  QuarantinedEventCounter,
} from './application/ports/quarantine-alert-ports.js';
export { PgQuarantinedEventCounter } from './infrastructure/pg-quarantined-event-counter.js';
export { CheckOperationalSignals } from './application/check-operational-signals.js';
export {
  ALERT_REPEAT_INTERVAL_MS,
  CLOCK_SKEW_THRESHOLD_MS,
  DENIALS_SPIKE_THRESHOLD,
  LOGIN_FAILURES_SPIKE_THRESHOLD,
  SPIKE_WINDOW_MS,
} from './application/check-operational-signals.js';
export type { OperationalSignalsSummary } from './application/check-operational-signals.js';
export { AlertCriticalEvents } from './application/alert-critical-events.js';
export { CRITICAL_EVENT_LOOKBACK_MS } from './application/alert-critical-events.js';
export type { CriticalEventAlertSummary } from './application/alert-critical-events.js';
export { AlertBrokenAuditChains } from './application/alert-broken-audit-chains.js';
export type {
  CriticalAuditEvent,
  CriticalEventAlertHistory,
  CriticalEventAlerter,
  CriticalEventCode,
  CriticalEventReader,
  DatabaseClockProbe,
  OperationalAlertHistory,
  OperationalAlerter,
  OperationalSignalCode,
  OperationalSignalReader,
} from './application/ports/operational-signal-ports.js';
export {
  PgCriticalEventReader,
  PgDatabaseClockProbe,
  PgOperationalSignalReader,
} from './infrastructure/pg-operational-signal-reader.js';
