/** Fachada pública del módulo `integrations` (ADR 0047): censura de identificadores, secretos y recifrado. */
export { maskIdentifier } from './domain/mask-identifier.js';
export {
  INTEGRATION_SECRET_FIELDS,
  integrationSecretContext,
} from './domain/integration-secret-context.js';
export type { IntegrationSecretField } from './domain/integration-secret-context.js';
export { ReencryptIntegrationSecrets } from './application/reencrypt-integration-secrets.js';
export type {
  IntegrationSecretStore,
  StaleIntegrationSecret,
} from './application/ports/integration-secret-store.js';
export { PgIntegrationSecretStore } from './infrastructure/pg-integration-secret-store.js';
export {
  INFRASTRUCTURE_ALERT_AGGREGATE,
  INFRASTRUCTURE_ALERT_CODES,
  INFRASTRUCTURE_ALERT_EVENT_TYPE,
  serializeInfrastructureAlert,
} from './domain/infrastructure-alert.js';
export type {
  InfrastructureAlertCode,
  InfrastructureAlertPayload,
} from './domain/infrastructure-alert.js';
export {
  INFRASTRUCTURE_ALERT_HANDLER_KEY,
  infrastructureAlertEmailKey,
  infrastructureAlertTelegramKey,
} from './domain/infrastructure-alert.js';
export { NotifyInfrastructureAlert } from './application/notify-infrastructure-alert.js';
export { ManageAlertSettings } from './application/manage-alert-settings.js';
export { PgAlertSettingsStore } from './infrastructure/pg-alert-settings-store.js';
export { PgInfrastructureAlertQueue } from './infrastructure/pg-infrastructure-alert-queue.js';
export { PgInfrastructureAlertHistory } from './infrastructure/pg-infrastructure-alert-history.js';
export type { InfrastructureAlertHistory } from './application/ports/infrastructure-alert-history.js';
export type { InfrastructureAlertQueue } from './application/ports/infrastructure-alert-queue.js';
export type {
  ActiveTelegramChannel,
  TelegramChannelKind,
  TelegramChannelStore,
} from './application/ports/telegram-channel-store.js';
export { GuardedHttpsClient } from './infrastructure/guarded-https-client.js';
export { createNodeHttpsTransport } from './infrastructure/node-https-transport.js';
export { PgTelegramChannelStore } from './infrastructure/pg-telegram-channel-store.js';
export { TelegramBotSender } from './infrastructure/telegram-bot-sender.js';
export { ManageTelegramIntegrations } from './application/manage-telegram-integrations.js';
export type { TestSendOutcome } from './application/manage-telegram-integrations.js';
export type { IntegrationRecord } from './application/ports/integration-repository.js';
export { PgIntegrationRepository } from './infrastructure/pg-integration-repository.js';
export { ManageSmtpSettings } from './application/manage-smtp-settings.js';
export type { SmtpTestOutcome } from './application/manage-smtp-settings.js';
export { PgSmtpSettingsStore } from './infrastructure/pg-smtp-settings-store.js';
export { ResolveOrganizationSmtp } from './application/resolve-organization-smtp.js';
export { openGuardedSmtpTransport } from './infrastructure/guarded-smtp-transport.js';
export { NodemailerSmtpTestSender } from './infrastructure/nodemailer-smtp-test-sender.js';
export { ManageAlertRecipients } from './application/manage-alert-recipients.js';
export type { LinkCodeIssued, ManagedRecipient } from './application/manage-alert-recipients.js';
export type {
  AlertRecipientRecord,
  AlertRecipientStore,
} from './application/ports/alert-recipient-store.js';
export { PgAlertRecipientStore } from './infrastructure/pg-alert-recipient-store.js';
export { SECURITY_ALERT_EVENT_CODES } from './domain/alert-recipient.js';
export type { SecurityAlertEventCode } from './domain/alert-recipient.js';
export { LinkTelegramRecipients } from './application/link-telegram-recipients.js';
export type {
  LinkRecipientsSummary,
  LinkTelegramRecipientsDeps,
} from './application/link-telegram-recipients.js';
export type {
  TelegramPrivateMessage,
  TelegramUpdatesReader,
  TelegramUpdatesResult,
} from './application/ports/telegram-updates-reader.js';
export { TelegramUpdatesClient } from './infrastructure/telegram-updates-client.js';
export { NotifySecurityAlert } from './application/notify-security-alert.js';
export { CriticalEventAlertQueue } from './application/critical-event-alert-queue.js';
export { PgSecurityAlertQueue } from './infrastructure/pg-security-alert-queue.js';
export { SECURITY_ALERT_EVENT_TYPE } from './domain/security-alert.js';
export { AccessSecurityAlertPermission } from './infrastructure/access-security-alert-permission.js';
export type { SecurityAlertPermission } from './application/notify-security-alert.js';
export { ReleaseRecipientsWithoutPermission } from './application/release-recipients-without-permission.js';
export type { ReleaseRecipientsSummary } from './application/release-recipients-without-permission.js';
