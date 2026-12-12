import { Module } from '@nestjs/common';
import type { DynamicModule, Provider } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';

import { ManagePersonRoles, ManageRoles } from '../modules/access/index.js';
import { RotateDataKey } from '../modules/maintenance/index.js';
import { DataKeyController } from '../modules/maintenance/interface/data-key.controller.js';
import { PersonRolesController } from '../modules/access/interface/person-roles.controller.js';
import { RolesController } from '../modules/access/interface/roles.controller.js';
import { ManageOidcClients } from '../modules/federation/index.js';
import { OidcClientsController } from '../modules/federation/interface/oidc-clients.controller.js';
import { IdempotencyInterceptor, IdempotencyService } from '../modules/idempotency/index.js';
import {
  ListDirectory,
  ListManaged,
  ManageGroups,
  ManageRootTransfer,
  ManageUsers,
} from '../modules/directory/index.js';
import { GroupsController } from '../modules/directory/interface/groups.controller.js';
import { RootTransferController } from '../modules/directory/interface/root-transfer.controller.js';
import { ReadAuditEvents } from '../modules/audit/index.js';
import { AuditController } from '../modules/audit/interface/audit.controller.js';
import { UsersController } from '../modules/directory/interface/users.controller.js';
import {
  AcceptInvitation,
  CreateInvitation,
  ListInvitations,
  ResendInvitation,
  ChangePassword,
  GetProfile,
  ListMySessions,
  Passkeys,
  RevokeMySession,
  Login,
  Logout,
  PreviewInvitation,
  SecondFactor,
  SessionService,
} from '../modules/identity/index.js';
import { AuthController, MeController } from '../modules/identity/interface/auth.controller.js';
import { FirstSetupController } from '../modules/provisioning/interface/first-setup.controller.js';
import { FirstRootSetup } from '../modules/provisioning/index.js';
import { InvitationsController } from '../modules/identity/interface/invitations.controller.js';
import {
  ManageAccounts,
  ManageSavedViews,
  GetAccountHealth,
  GetCredentialHealthSummary,
  ListRotationTasks,
  ManageCredentials,
  ManageShares,
  GrantEmergencyAccess,
  ManageAccessRequests,
  ImportCredentials,
  ManageTotp,
} from '../modules/vault/index.js';
import {
  AccountsController,
  PlatformsController,
} from '../modules/vault/interface/accounts.controller.js';
import { AccessRequestsController } from '../modules/vault/interface/access-requests.controller.js';
import { SavedViewsController } from '../modules/vault/interface/saved-views.controller.js';
import {
  AccountEmergencyAccessController,
  AccountSharesController,
} from '../modules/vault/interface/shares.controller.js';
import {
  AccountCredentialsController,
  AccountHealthController,
  CredentialHealthSummaryController,
  CredentialsController,
} from '../modules/vault/interface/credentials.controller.js';
import { CredentialImportController } from '../modules/vault/interface/credential-import.controller.js';
import { TotpController } from '../modules/vault/interface/totp.controller.js';
import { RotationTasksController } from '../modules/vault/interface/rotation-tasks.controller.js';
import {
  ListInboundDirectory,
  ManageInboundConfiguration,
  ManageInboundSourceConnection,
  ManageInboundViewShares,
  ReadInboundCodes,
  RevealInboundResets,
  PreviewInboundMail,
  RequestInboundMailDelete,
} from '../modules/inbound-codes/index.js';
import { InboundConfigurationController } from '../modules/inbound-codes/interface/inbound-configuration.controller.js';
import { InboundSourceConnectionController } from '../modules/inbound-codes/interface/inbound-source-connection.controller.js';
import { InboundCodesController } from '../modules/inbound-codes/interface/inbound-codes.controller.js';
import { InboundDirectoryController } from '../modules/inbound-codes/interface/inbound-directory.controller.js';
import { InboundMailDeleteController } from '../modules/inbound-codes/interface/inbound-mail-delete.controller.js';
import { InboundMailPreviewController } from '../modules/inbound-codes/interface/inbound-mail-preview.controller.js';
import { InboundResetsController } from '../modules/inbound-codes/interface/inbound-resets.controller.js';
import { InboundViewSharesController } from '../modules/inbound-codes/interface/inbound-view-shares.controller.js';
import {
  ManageAlertRecipients,
  ManageAlertSettings,
  ManageSmtpSettings,
  ManageTelegramIntegrations,
} from '../modules/integrations/index.js';
import { SmtpSettingsController } from '../modules/integrations/interface/smtp-settings.controller.js';
import { AlertSettingsController } from '../modules/integrations/interface/alert-settings.controller.js';
import { SecurityRecipientsController } from '../modules/integrations/interface/security-recipients.controller.js';
import { IntegrationsController } from '../modules/integrations/interface/integrations.controller.js';
import { CsrfGuard } from '../shared/http/csrf.guard.js';
import { RateLimitGuard } from '../shared/http/rate-limit.guard.js';
import {
  REQUEST_CONTEXT_RUNNER,
  RequestContextInterceptor,
} from '../modules/identity/interface/request-context.interceptor.js';
import { SessionGuard } from '../modules/identity/interface/session.guard.js';
import type { Container } from './container.js';
import { HealthController } from './health.controller.js';

@Module({})
export class AppModule {
  /**
   * Sin contenedor solo responde la comprobación de vida (pruebas de cabeceras); con contenedor
   * se montan los controladores de negocio y las guardas globales, en este orden:
   * límite por IP, CSRF y sesión.
   */
  static register(container: Container | null, appOrigin: string): DynamicModule {
    if (container === null) return { module: AppModule, controllers: [HealthController] };

    const providers: Provider[] = [
      { provide: SessionService, useValue: container.sessions },
      { provide: FirstRootSetup, useValue: container.firstRootSetup },
      { provide: Login, useValue: container.login },
      { provide: Logout, useValue: container.logout },
      { provide: SecondFactor, useValue: container.secondFactor },
      { provide: ChangePassword, useValue: container.changePassword },
      { provide: CreateInvitation, useValue: container.createInvitation },
      { provide: PreviewInvitation, useValue: container.previewInvitation },
      { provide: AcceptInvitation, useValue: container.acceptInvitation },
      { provide: GetProfile, useValue: container.getProfile },
      { provide: ListMySessions, useValue: container.listMySessions },
      { provide: RevokeMySession, useValue: container.revokeMySession },
      { provide: ListDirectory, useValue: container.listDirectory },
      { provide: ListManaged, useValue: container.listManaged },
      { provide: ReadAuditEvents, useValue: container.readAuditEvents },
      { provide: ManageUsers, useValue: container.manageUsers },
      { provide: ManageGroups, useValue: container.manageGroups },
      { provide: ManageOidcClients, useValue: container.manageOidcClients },
      { provide: ManageRootTransfer, useValue: container.manageRootTransfer },
      { provide: REQUEST_CONTEXT_RUNNER, useValue: container.requestContext },
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: APP_GUARD, useFactory: () => new CsrfGuard(appOrigin) },
      { provide: APP_GUARD, useClass: SessionGuard },
      { provide: Passkeys, useValue: container.passkeys },
      { provide: ListInvitations, useValue: container.listInvitations },
      { provide: ResendInvitation, useValue: container.resendInvitation },
      { provide: ManageRoles, useValue: container.manageRoles },
      { provide: ManagePersonRoles, useValue: container.managePersonRoles },
      { provide: RotateDataKey, useValue: container.rotateDataKey },
      { provide: ManageAccounts, useValue: container.manageAccounts },
      { provide: ManageSavedViews, useValue: container.manageSavedViews },
      { provide: ManageCredentials, useValue: container.manageCredentials },
      { provide: GetAccountHealth, useValue: container.getAccountHealth },
      { provide: ListRotationTasks, useValue: container.listRotationTasks },
      {
        provide: GetCredentialHealthSummary,
        useValue: container.getCredentialHealthSummary,
      },
      { provide: ManageShares, useValue: container.manageShares },
      { provide: GrantEmergencyAccess, useValue: container.grantEmergencyAccess },
      { provide: ManageAccessRequests, useValue: container.manageAccessRequests },
      { provide: ImportCredentials, useValue: container.importCredentials },
      { provide: ManageTotp, useValue: container.manageTotp },
      { provide: ListInboundDirectory, useValue: container.listInboundDirectory },
      { provide: ReadInboundCodes, useValue: container.readInboundCodes },
      { provide: RevealInboundResets, useValue: container.revealInboundResets },
      { provide: RequestInboundMailDelete, useValue: container.requestInboundMailDelete },
      { provide: PreviewInboundMail, useValue: container.previewInboundMail },
      { provide: ManageInboundConfiguration, useValue: container.manageInboundConfiguration },
      {
        provide: ManageInboundSourceConnection,
        useValue: container.manageInboundSourceConnection,
      },
      { provide: ManageAlertRecipients, useValue: container.manageAlertRecipients },
      { provide: ManageAlertSettings, useValue: container.manageAlertSettings },
      { provide: ManageSmtpSettings, useValue: container.manageSmtpSettings },
      { provide: ManageTelegramIntegrations, useValue: container.manageTelegramIntegrations },
      { provide: ManageInboundViewShares, useValue: container.manageInboundViewShares },
      { provide: IdempotencyService, useValue: container.idempotency },
      { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
      { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    ];
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        MeController,
        InvitationsController,
        FirstSetupController,
        RolesController,
        PersonRolesController,
        DataKeyController,
        UsersController,
        AuditController,
        RootTransferController,
        GroupsController,
        OidcClientsController,
        PlatformsController,
        AccountsController,
        SavedViewsController,
        AccountCredentialsController,
        AccountHealthController,
        CredentialHealthSummaryController,
        RotationTasksController,
        AccountSharesController,
        AccountEmergencyAccessController,
        AccessRequestsController,
        CredentialsController,
        CredentialImportController,
        TotpController,
        InboundCodesController,
        InboundDirectoryController,
        InboundResetsController,
        InboundMailDeleteController,
        InboundMailPreviewController,
        InboundViewSharesController,
        InboundConfigurationController,
        InboundSourceConnectionController,
        IntegrationsController,
        SmtpSettingsController,
        AlertSettingsController,
        SecurityRecipientsController,
      ],
      providers,
    };
  }
}
