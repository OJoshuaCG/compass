/** Fachada pública del módulo `audit`. */
export { RecordAuditEvent } from './application/record-audit-event.js';
export type { AuditLog } from './application/record-audit-event.js';
export { VerifyAuditChain } from './application/verify-audit-chain.js';
export type { AuditEventRepository } from './application/ports/audit-event-repository.js';
export type {
  AuditEventCountQuery,
  AuditEventCounter,
} from './application/ports/audit-event-counter.js';
export type {
  AuditEvent,
  AuditEventInput,
  AuditMetadata,
  AuditOutcome,
  ChainVerification,
  NewAuditEvent,
} from './domain/audit-event.js';
export { PgAuditEventRepository } from './infrastructure/pg-audit-event-repository.js';
export {
  AUDIT_ANCHOR_RETENTION_YEARS,
  AnchorAuditChain,
  auditAnchorRetainUntil,
} from './application/anchor-audit-chain.js';
export type { AnchorFailure, AnchorSummary } from './application/anchor-audit-chain.js';
export type {
  AnchorFailureAlerter,
  AnchorOrganizationLister,
  AuditAnchorLedger,
  AuditAnchorPublisher,
} from './application/ports/audit-anchor-ports.js';
export type { AuditAnchor, AuditAnchorManifest } from './domain/audit-anchor.js';
export { toAuditAnchorManifest } from './domain/audit-anchor.js';
export { PgAuditAnchorLedger } from './infrastructure/pg-audit-anchor-ledger.js';
export {
  AuditAnchorPublishError,
  S3AuditAnchorPublisher,
} from './infrastructure/s3-audit-anchor-publisher.js';
export { VerifyAuditChains } from './application/verify-audit-chains.js';
export type {
  BrokenChain,
  ChainVerificationFailure,
  ChainsVerificationSummary,
} from './application/verify-audit-chains.js';
export {
  AUDIT_PARTITION_MIN_RUNWAY_MONTHS,
  AUDIT_PARTITION_TARGET_AHEAD_MONTHS,
  EnsureAuditPartitions,
} from './application/ensure-audit-partitions.js';
export type { PartitionSummary } from './application/ensure-audit-partitions.js';
export type { AuditPartitionAdmin } from './application/ports/audit-partition-ports.js';
export { PgAuditPartitionAdmin } from './infrastructure/pg-audit-partition-admin.js';
export { ReadAuditEvents } from './application/read-audit-events.js';
export type {
  AuditEventsPageView,
  AuditReadAuthorizer,
  ReadAuditEventsQuery,
} from './application/read-audit-events.js';
export type {
  AuditChainHead,
  AuditEventPage,
  AuditEventReadQuery,
  AuditEventReader,
  AuditEventRow,
} from './application/ports/audit-event-reader.js';
export type { AuditReadScope } from './domain/audit-categories.js';
export { PgAuditEventReader } from './infrastructure/pg-audit-event-reader.js';
export { MAX_VERIFIED_MANIFESTS, VerifyAuditAnchors } from './application/verify-audit-anchors.js';
export type {
  AnchorVerificationFailure,
  AnchorVerificationSummary,
} from './application/verify-audit-anchors.js';
export { ArchiveObjectRejectedError } from './application/ports/audit-anchor-verification-ports.js';
export type {
  AuditAnchorArchive,
  AuditAnchorLocalSource,
} from './application/ports/audit-anchor-verification-ports.js';
export { ANCHOR_FINDING_CODES, ANCHOR_STALE_AFTER_MS } from './domain/audit-anchor-verification.js';
export type { AnchorFinding, AnchorFindingCode } from './domain/audit-anchor-verification.js';
export {
  AuditAnchorArchiveError,
  S3AuditAnchorArchive,
} from './infrastructure/s3-audit-anchor-archive.js';
export { PgAuditAnchorSource } from './infrastructure/pg-audit-anchor-source.js';
