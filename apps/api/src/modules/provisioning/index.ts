/** Fachada pública del módulo `provisioning` (operaciones: alta de organizaciones y recuperación de la Raíz). */
export { BootstrapOrganization } from './application/bootstrap-organization.js';
export type {
  BootstrapInput,
  BootstrapResult,
  OrganizationSeeder,
} from './application/bootstrap-organization.js';
export { PgOrganizationSeeder } from './infrastructure/pg-organization-seeder.js';
export { FirstRootSetup } from './application/first-root-setup.js';
export type {
  FirstSetupInput,
  FirstSetupRejection,
  FirstSetupResult,
} from './application/first-root-setup.js';
export type { CustodyGroup } from './application/emergency-codes.js';
export {
  RecoverRoot,
  ROOT_RECOVERY_REJECTED,
  RootRecoveryRejectedError,
} from './application/recover-root.js';
export type {
  AdministratorContact,
  AdministratorNotifier,
  RootRecoveryInput,
  RootRecoveryResult,
  RootRecoveryStore,
} from './application/recover-root.js';
export { PgRootRecoveryStore } from './infrastructure/pg-root-recovery-store.js';
export {
  RegenerateRootPassword,
  ROOT_PASSWORD_REGENERATION_REJECTED,
  RootPasswordRegenerationRejectedError,
} from './application/regenerate-root-password.js';
export type {
  RootPasswordRegenerationResult,
  RootPasswordRegenerationStore,
} from './application/regenerate-root-password.js';
export { PgRootPasswordRegenerationStore } from './infrastructure/pg-root-password-regeneration-store.js';
export { PgEmergencyCodeInvalidator } from './infrastructure/pg-emergency-code-invalidator.js';
export { MailerAdministratorNotifier } from './infrastructure/mailer-administrator-notifier.js';
export {
  EMERGENCY_CODE_REISSUE_REJECTED,
  EmergencyCodeReissueRejectedError,
  ReissueEmergencyCodes,
} from './application/reissue-emergency-codes.js';
export type {
  EmergencyCodeReissueResult,
  EmergencyCodeReissueStore,
} from './application/reissue-emergency-codes.js';
export { PgEmergencyCodeReissueStore } from './infrastructure/pg-emergency-code-reissue-store.js';
