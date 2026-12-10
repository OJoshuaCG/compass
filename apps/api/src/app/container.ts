/**
 * Raíz de composición: el único lugar que conoce todas las capas y une cada puerto con su adaptador.
 * Los módulos no se importan entre sí salvo por su fachada; el cableado concreto vive aquí.
 */
import { lookup as resolveDnsRecords } from 'node:dns/promises';

import type { Pool } from 'pg';
import type { Logger } from 'pino';

import {
  Authorizer,
  DenialGrouper,
  ManagePersonRoles,
  ManageRoles,
  OffboardingPermissionChecker,
  PgRoleRepository,
  RankRoleAdjuster,
  REAUTH_WINDOW_MS,
  RootRoleHandoverAdapter,
} from '../modules/access/index.js';
import {
  PgAuditEventReader,
  PgAuditEventRepository,
  ReadAuditEvents,
  RecordAuditEvent,
} from '../modules/audit/index.js';
import {
  API_PROCESS_AUDIT_ACTOR,
  DataKeyResolver,
  DekCache,
  NodeCryptoPrimitives,
  NodeJwtSigner,
  NodeSigningKeyGenerator,
  PgDataKeyRepository,
  PgSigningKeyStore,
  PlatformEnvelope,
  SecretCipher,
  SigningKeyService,
} from '../modules/crypto/index.js';
import type { KeyManagementPort } from '../modules/crypto/index.js';
import { GrantRevokingSessionRepository } from './grant-revoking-session-repository.js';
import { buildOidcWiring } from './oidc-wiring.js';
import type { OidcWiringSettings } from './oidc-wiring.js';
import {
  ManageOidcClients,
  BACKCHANNEL_LOGOUT_EVENT_TYPE,
  GuardedBackchannelLogoutSender,
  PgBackchannelLogoutQueue,
  PgGrantStore,
  PgOidcClientStore,
  RevokeGrants,
  SendBackchannelLogout,
} from '../modules/federation/index.js';
import { IdempotencyService, PgIdempotencyStore } from '../modules/idempotency/index.js';
import { PgOrganizationLister, RotateDataKey } from '../modules/maintenance/index.js';
import {
  OutboxHandlerRegistry,
  OutboxPoller,
  OutboxWorker,
  PgOutboxDeliveryReceipts,
  PgOutboxRepository,
} from '../modules/outbox/index.js';
import type { OutboxRunOptions } from '../modules/outbox/index.js';
import {
  CreateUser,
  ListDirectory,
  ListManaged,
  CompleteRootTransfers,
  ManageGroups,
  ManageRootTransfer,
  ManageUsers,
  PgGroupStore,
  PgRootTransferNoticeQueue,
  PgRootTransferStore,
  RootTransferFinalizer,
  NotifyOffboarding,
  NotifyRootTransfer,
  NotifyRankChanged,
  OffboardAccounts,
  PgOffboardingNoticeQueue,
  PgRankChangeNoticeQueue,
  ReassignOffboardedAccounts,
  PgUserDirectory,
  RANK_CHANGE_NOTICE_EVENT_TYPE,
  OFFBOARDING_NOTICE_EVENT_TYPE,
  ROOT_TRANSFER_NOTICE_EVENT_TYPE,
  offboardingNoticeDeliveriesOver,
  rankChangeNoticeHandlerKey,
} from '../modules/directory/index.js';
import {
  AcceptInvitation,
  Argon2PasswordHasher,
  ChangePassword,
  CreateInvitation,
  ListInvitations,
  Passkeys,
  PgChallengeStore,
  PgPasskeyRepository,
  ResendInvitation,
  SimpleWebAuthnEngine,
  GetProfile,
  ListMySessions,
  RevokeMySession,
  InMemoryLoginAttemptStore,
  Login,
  Logout,
  NotifySecurityNotice,
  OtplibTotpEngine,
  PgCredentialRepository,
  RootAccessRevokerAdapter,
  PgInvitationRepository,
  PgPreAuthLookup,
  PgSecurityNoticeQueue,
  PgSessionRepository,
  PreviewInvitation,
  SECURITY_NOTICE_EVENT_TYPE,
  SecondFactor,
  securityNoticeHandlerKey,
  SessionService,
  ZxcvbnPasswordStrength,
} from '../modules/identity/index.js';
import type { Argon2Params } from '../modules/identity/index.js';
import {
  BootstrapOrganization,
  FirstRootSetup,
  PgOrganizationSeeder,
  PgEmergencyCodeInvalidator,
} from '../modules/provisioning/index.js';
import { OrganizationMailer, SmtpMailer } from '../modules/notification/index.js';
import type { Mailer } from '../modules/notification/index.js';
import {
  GetAccountHealth,
  GetCredentialHealthSummary,
  ListRotationTasks,
  PgRotationTaskStore,
  ManageAccounts,
  ManageSavedViews,
  GrantEmergencyAccess,
  ManageAccessRequests,
  PgAccessRequestRepository,
  ManageShares,
  ManageCredentials,
  EnqueuePendingTotpNotices,
  ImportCredentials,
  InMemoryTotpConfirmAttemptStore,
  ManageTotp,
  NotifyPendingTotpUnconfirmed,
  NotifyRevealLimitExceeded,
  GenerateTotpCode,
  OtplibTotpGenerator,
  TOTP_SECRET_FIELD,
  ZxcvbnPasswordStrengthScorer,
  PENDING_TOTP_NOTICE_EVENT_TYPE,
  PgAccountRepository,
  PgCredentialHealthReader,
  PgOffboardingAccessCleanup,
  PgOffboardingAccountStore,
  PgOffboardingRotationStore,
  PgPendingTotpNoticeStore,
  PgSavedViewRepository,
  PgTotpRepository,
  PgShareRepository,
  PgVaultCredentialRepository,
  pendingTotpNoticeHandlerKey,
  REVEAL_LIMIT_NOTICE_EVENT_TYPE,
  revealLimitNoticeHandlerKey,
} from '../modules/vault/index.js';
import {
  ListInboundDirectory,
  ManageInboundConfiguration,
  ManageInboundSourceConnection,
  ManageInboundViewShares,
  PgInboundConfigurationRepository,
  PgInboundDirectory,
  PgInboundSourceConnectionRepository,
  PgInboundViewReader,
  PgInboundViewShareRepository,
  NetworkGuard,
  NotifyResetRevealed,
  PgInboundResetStore,
  PgMailDeleteRequestStore,
  PgMailPreviewRequestStore,
  PreviewInboundMail,
  RequestInboundMailDelete,
  ReadInboundCodes,
  RevealInboundResets,
  RESET_REVEAL_NOTICE_EVENT_TYPE,
  resetRevealNoticeHandlerKey,
} from '../modules/inbound-codes/index.js';
import {
  GuardedHttpsClient,
  INFRASTRUCTURE_ALERT_EVENT_TYPE,
  ManageAlertSettings,
  ManageSmtpSettings,
  ManageAlertRecipients,
  ManageTelegramIntegrations,
  PgAlertRecipientStore,
  NodemailerSmtpTestSender,
  PgSmtpSettingsStore,
  ResolveOrganizationSmtp,
  openGuardedSmtpTransport,
  NotifyInfrastructureAlert,
  AccessSecurityAlertPermission,
  NotifySecurityAlert,
  SECURITY_ALERT_EVENT_TYPE,
  PgAlertSettingsStore,
  PgIntegrationRepository,
  PgTelegramChannelStore,
  TelegramBotSender,
  createNodeHttpsTransport,
} from '../modules/integrations/index.js';
import type { TotpCodeSource } from '../modules/vault/index.js';
import { PgTenantScope, PgUnitOfWork } from '../modules/organization/index.js';
import type { Clock } from '../shared/kernel/index.js';
import { AsyncLocalRequestContext } from '../shared/infrastructure/async-local-request-context.js';
import { SystemClock } from '../shared/infrastructure/system-clock.js';
import { UuidV7Generator } from '../shared/infrastructure/uuid-v7-generator.js';

export interface ContainerOptions {
  /** Pool de la aplicación (rol `iam_app`, sin BYPASSRLS). */
  readonly pool: Pool;
  /** Pool pequeño y separado para transacciones independientes (ver `PgUnitOfWork`). */
  readonly independentPool: Pool;
  readonly mailer: Mailer;
  /** Sitio donde corre la aplicación: de aquí salen el origen y el identificador de las llaves de acceso. */
  readonly webauthn: { readonly rpName: string; readonly rpId: string; readonly origin: string };
  readonly kms: KeyManagementPort;
  readonly logger: Logger;
  /** Solo para pruebas: parámetros de Argon2 más baratos. */
  readonly argon2?: Argon2Params;
  /** Solo para pruebas: reloj controlable. */
  readonly clock?: Clock;
  /** Pausa entre pasadas del publicador del outbox (ms); ver `OUTBOX_POLL_INTERVAL_MS`. */
  readonly outboxPollIntervalMs?: number;
  /** `FIRST_SETUP_TOKEN` (ADR 0046): sin valor, la ruta de configuración inicial queda cerrada. */
  readonly firstSetupToken?: string;
  /**
   * Redes privadas (IP o CIDR) a las que pueden avisar los clientes OIDC marcados con
   * `allowPrivateNetworkBackchannel`; ver `OIDC_BACKCHANNEL_PRIVATE_NETWORKS`. Vacío: ninguna.
   */
  readonly oidcBackchannelPrivateNetworks?: readonly string[];
  /**
   * Origen de los códigos TOTP al emitirlos (COD-4, ADR 0053). Sin valor, la API los genera ella misma
   * (el modo por defecto, también en producción, ADR 0054). Con un origen remoto (opcional), la API no descifra ninguna semilla para emitir códigos.
   */
  readonly totpCodeSource?: TotpCodeSource;
}

/** Pausa por defecto entre pasadas del publicador; la configuración de la API la sobrescribe. */
const DEFAULT_OUTBOX_POLL_INTERVAL_MS = 5000;

export function buildContainer(options: ContainerOptions) {
  const { pool, independentPool, mailer: environmentMailer, kms, logger } = options;
  // Único rastro de un aviso de seguridad que ni salió ni pudo auditarse: solo el tipo, sin destinatario.
  const reportNoticeLost = (kind: string): void => {
    logger.error({ kind }, 'security notice lost: delivery and its audit event both failed');
  };
  const clock = options.clock ?? new SystemClock();
  const ids = new UuidV7Generator();
  const primitives = new NodeCryptoPrimitives();
  const requestContext = new AsyncLocalRequestContext();
  const uow = new PgUnitOfWork(pool, requestContext, independentPool);
  const scope = new PgTenantScope(requestContext, uow);
  const independently = <T>(fn: () => Promise<T>): Promise<T> => uow.runIndependent(fn);

  // crypto
  const keys = new DataKeyResolver({
    repository: new PgDataKeyRepository(uow),
    kms,
    cache: new DekCache({ clock }),
    clock,
    independently,
  });
  const cipher = new SecretCipher({ keys, primitives });

  // Correo saliente: cada organización puede tener su servidor SMTP (ADR 0047, enmienda del 2026-11-17);
  // sin él se usa el de las variables de entorno. El servidor lo escribe una persona de la organización, por
  // eso el envío pasa por un guardia de red (sin excepciones de redes privadas), igual que Telegram.
  const smtpSettingsStore = new PgSmtpSettingsStore(uow);
  const outboundHostGuard = new NetworkGuard(async (host) => {
    const records = await resolveDnsRecords(host, { all: true });
    return records.map((record) => record.address);
  });
  const resolveOrganizationSmtp = new ResolveOrganizationSmtp({
    context: requestContext,
    uow,
    settings: smtpSettingsStore,
    cipher,
  });
  const mailer = new OrganizationMailer(environmentMailer, {
    select: async () => {
      const resolved = await resolveOrganizationSmtp.resolve();
      if (resolved === null) return null;
      const opened = await openGuardedSmtpTransport(
        outboundHostGuard,
        resolved.connection,
        resolved.password,
      );
      // Un destino no permitido LANZA (no cae al servidor del entorno): ver `MailerSelector`.
      if (!opened.ok) throw new Error(`Organization SMTP host rejected: ${opened.code}`);
      return new SmtpMailer(
        {
          host: resolved.connection.host,
          port: resolved.connection.port,
          security: resolved.connection.security,
          user: resolved.connection.username,
          password: resolved.password,
          from: resolved.connection.fromAddress,
          baseUrl: options.webauthn.origin,
        },
        undefined,
        opened.transport,
      );
    },
  });

  // audit
  const auditEvents = new PgAuditEventRepository(uow);
  const audit = new RecordAuditEvent({
    repository: auditEvents,
    context: requestContext,
    ids,
  });

  // directory + access
  const directory = new PgUserDirectory(uow);
  const roles = new PgRoleRepository(uow);
  const authorizer = new Authorizer({
    context: requestContext,
    directory,
    roles,
    audit,
    clock,
    denialGrouper: new DenialGrouper(clock),
    independently,
  });
  const createUser = new CreateUser({ directory, ids });
  const listDirectory = new ListDirectory({ directory, uow, authorizer });
  const listManaged = new ListManaged({ directory, uow, authorizer, roleNames: roles });
  const rotationTasks = new PgRotationTaskStore(uow);
  const readAuditEvents = new ReadAuditEvents({
    reader: new PgAuditEventReader(uow),
    uow,
    authorizer,
    clock,
  });
  const shareRepository = new PgShareRepository(uow);

  // identity
  const lookup = new PgPreAuthLookup(pool);
  // Cerrar o revocar una sesión borra sus concesiones OIDC y lo audita en la misma transacción (ADR 0051 §3).
  const revokeGrants = new RevokeGrants(new PgGrantStore(uow), new PgBackchannelLogoutQueue(uow));
  const sessionRepository = new GrantRevokingSessionRepository({
    inner: new PgSessionRepository(uow),
    grants: revokeGrants,
    audit,
    context: requestContext,
  });
  const credentials = new PgCredentialRepository(uow);
  // Transferencia de la Raíz: el cierre (a mano o por el proceso periódico) comparte este ensamblaje.
  const rootTransferStore = new PgRootTransferStore(uow);
  const rootTransferFinalizer = new RootTransferFinalizer({
    context: requestContext,
    directory,
    swap: directory,
    roles: new RootRoleHandoverAdapter({ roles }),
    access: new RootAccessRevokerAdapter({ sessions: sessionRepository, credentials }),
    emergencyCodes: new PgEmergencyCodeInvalidator(uow),
    store: rootTransferStore,
    notices: new PgRootTransferNoticeQueue(uow),
    audit,
    clock,
  });
  const invitations = new PgInvitationRepository(uow);
  const hasher = new Argon2PasswordHasher(options.argon2);
  const strength = new ZxcvbnPasswordStrength();
  const totp = new OtplibTotpEngine();
  const attempts = new InMemoryLoginAttemptStore();
  const sessions = new SessionService({
    sessions: sessionRepository,
    lookup,
    scope,
    primitives,
    ids,
    clock,
  });

  const passkeyRepository = new PgPasskeyRepository(uow);
  const challenges = new PgChallengeStore(uow);
  const webauthn = new SimpleWebAuthnEngine(options.webauthn);
  const login = new Login({
    lookup,
    hasher,
    attempts,
    scope,
    sessions,
    credentials,
    passkeys: passkeyRepository,
    audit,
    clock,
  });

  // outbox: cada módulo registra sus manejadores en `outboxHandlers` antes de llamar a
  // `outboxPoller.start()`. Un tipo sin manejador espera pendiente, sin gastar intentos, hasta que se registre.
  const outboxHandlers = new OutboxHandlerRegistry();
  const outboxDeliveryReceipts = new PgOutboxDeliveryReceipts(uow, uow);
  // Claves de firma del emisor OIDC: las usan el proveedor (id token) y el aviso de logout por canal trasero.
  const signingKeys = new SigningKeyService({
    store: new PgSigningKeyStore(pool),
    generator: new NodeSigningKeyGenerator(),
    envelope: new PlatformEnvelope({ kms, primitives }),
    // El proceso de la API solo crea la clave inicial si no hay ninguna; la rotación la hace el comando.
    actor: API_PROCESS_AUDIT_ACTOR,
  });
  // Aviso de logout a las aplicaciones (ADR 0052): la dirección la escribe una persona de la organización,
  // así que pasa por guardias de red. El segundo guardia admite solo las redes privadas del despliegue.
  const backchannelPrivateGuard = new NetworkGuard(async (host) => {
    const records = await resolveDnsRecords(host, { all: true });
    return records.map((record) => record.address);
  }, options.oidcBackchannelPrivateNetworks ?? []);
  const jwtSigner = new NodeJwtSigner(signingKeys);
  const sendBackchannelLogout = new SendBackchannelLogout({
    issuer: options.webauthn.origin,
    clients: new PgOidcClientStore(uow),
    signer: { sign: (claims) => jwtSigner.sign(claims, 'logout+jwt') },
    sender: new GuardedBackchannelLogoutSender(
      new GuardedHttpsClient(outboundHostGuard, createNodeHttpsTransport()),
      new GuardedHttpsClient(backchannelPrivateGuard, createNodeHttpsTransport()),
    ),
    deliveries: outboxDeliveryReceipts,
    ids,
    clock,
  });
  outboxHandlers.register(BACKCHANNEL_LOGOUT_EVENT_TYPE, (event) =>
    sendBackchannelLogout.handle({ eventId: event.id, payload: event.payload }),
  );
  // Aviso a la Raíz por superar el tope de revelaciones (ADR 0031, R2a). Usa el puerto de correo existente.
  const notifyRevealLimitExceeded = new NotifyRevealLimitExceeded({
    directory,
    mailer,
    clock,
    deliveries: {
      wasDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.wasDelivered(eventId, revealLimitNoticeHandlerKey(recipientId)),
      markDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.markDelivered(eventId, revealLimitNoticeHandlerKey(recipientId)),
    },
  });
  outboxHandlers.register(REVEAL_LIMIT_NOTICE_EVENT_TYPE, (event) =>
    notifyRevealLimitExceeded.handle({ eventId: event.id, payload: event.payload }),
  );
  // Aviso a la persona cuyo rango cambió, con el nombre de quien lo hizo.
  const notifyRankChanged = new NotifyRankChanged({
    directory,
    mailer,
    deliveries: {
      wasDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.wasDelivered(eventId, rankChangeNoticeHandlerKey(recipientId)),
      markDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.markDelivered(eventId, rankChangeNoticeHandlerKey(recipientId)),
    },
  });
  outboxHandlers.register(RANK_CHANGE_NOTICE_EVENT_TYPE, (event) =>
    notifyRankChanged.handle({ eventId: event.id, payload: event.payload }),
  );
  // Avisos de una baja: a quien recibe cuentas fuera de su rama, a Administradores y Raíz si alguna cuenta
  // quedó sin responsable, y el informe a quien dio la baja (solo conteos).
  const notifyOffboarding = new NotifyOffboarding({
    directory,
    mailer,
    deliveries: offboardingNoticeDeliveriesOver(outboxDeliveryReceipts),
  });
  outboxHandlers.register(OFFBOARDING_NOTICE_EVENT_TYPE, (event) =>
    notifyOffboarding.handle({ eventId: event.id, payload: event.payload }),
  );
  // Avisos de la transferencia de la Raíz: a quien entrega, a quien recibe y a los Administradores.
  const notifyRootTransfer = new NotifyRootTransfer({
    directory,
    mailer,
    receipts: outboxDeliveryReceipts,
  });
  outboxHandlers.register(ROOT_TRANSFER_NOTICE_EVENT_TYPE, (event) =>
    notifyRootTransfer.handle({ eventId: event.id, payload: event.payload }),
  );
  // Aviso a la Raíz cada vez que alguien revela restablecimientos de una vista (ADR 0045, IC-5c).
  const notifyResetRevealed = new NotifyResetRevealed({
    directory,
    mailer,
    deliveries: {
      wasDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.wasDelivered(eventId, resetRevealNoticeHandlerKey(recipientId)),
      markDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.markDelivered(eventId, resetRevealNoticeHandlerKey(recipientId)),
    },
  });
  outboxHandlers.register(RESET_REVEAL_NOTICE_EVENT_TYPE, (event) =>
    notifyResetRevealed.handle({ eventId: event.id, payload: event.payload }),
  );
  // Alertas de infraestructura al chat de Telegram de la Raíz (ADR 0047). Telegram es un host público
  // fijo: el guardia de red no lleva excepciones de redes privadas.
  const telegramSender = new TelegramBotSender(
    new GuardedHttpsClient(outboundHostGuard, createNodeHttpsTransport()),
  );
  const notifyInfrastructureAlert = new NotifyInfrastructureAlert({
    settings: new PgAlertSettingsStore(uow),
    channels: new PgTelegramChannelStore(uow),
    cipher,
    sender: telegramSender,
    directory,
    mailer,
    deliveries: outboxDeliveryReceipts,
  });
  outboxHandlers.register(INFRASTRUCTURE_ALERT_EVENT_TYPE, (event) =>
    notifyInfrastructureAlert.handle({
      eventId: event.id,
      organizationId: event.organizationId,
      payload: event.payload,
    }),
  );
  // Avisos de seguridad (eventos críticos) a quienes vincularon su propio Telegram (COD-25, ADR 0047).
  const notifySecurityAlert = new NotifySecurityAlert({
    recipients: new PgAlertRecipientStore(uow),
    permission: new AccessSecurityAlertPermission(new PgRoleRepository(uow)),
    integrations: new PgIntegrationRepository(uow),
    cipher,
    sender: telegramSender,
    deliveries: outboxDeliveryReceipts,
  });
  outboxHandlers.register(SECURITY_ALERT_EVENT_TYPE, (event) =>
    notifySecurityAlert.handle({
      eventId: event.id,
      organizationId: event.organizationId,
      payload: event.payload,
    }),
  );
  // Aviso de seguridad a la dueña de la cuenta (hoy: baja de su app de autenticación). Solo a ella.
  const notifySecurityNotice = new NotifySecurityNotice({
    directory,
    mailer,
    deliveries: {
      wasDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.wasDelivered(eventId, securityNoticeHandlerKey(recipientId)),
      markDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.markDelivered(eventId, securityNoticeHandlerKey(recipientId)),
    },
  });
  outboxHandlers.register(SECURITY_NOTICE_EVENT_TYPE, (event) =>
    notifySecurityNotice.handle({ eventId: event.id, payload: event.payload }),
  );
  // Aviso a quien registró un segundo factor que lleva 24 h sin confirmar (S10). Solo a quien lo registró.
  const notifyPendingTotpUnconfirmed = new NotifyPendingTotpUnconfirmed({
    directory,
    totps: new PgTotpRepository(uow),
    credentials: new PgVaultCredentialRepository(uow),
    mailer,
    deliveries: {
      wasDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.wasDelivered(eventId, pendingTotpNoticeHandlerKey(recipientId)),
      markDelivered: (eventId, recipientId) =>
        outboxDeliveryReceipts.markDelivered(eventId, pendingTotpNoticeHandlerKey(recipientId)),
    },
  });
  outboxHandlers.register(PENDING_TOTP_NOTICE_EVENT_TYPE, (event) =>
    notifyPendingTotpUnconfirmed.handle({ eventId: event.id, payload: event.payload }),
  );
  const organizationLister = new PgOrganizationLister(pool);
  // Configuración inicial (ADR 0046): la organización nace por la función definer de la base de datos,
  // con el pool de la aplicación; no hace falta ningún rol con BYPASSRLS.
  const firstRootSetup = new FirstRootSetup({
    configuredToken: options.firstSetupToken,
    organizations: organizationLister,
    bootstrap: new BootstrapOrganization({
      seeder: new PgOrganizationSeeder(pool, 'first-setup'),
      hasher,
      strength,
      ids,
      randomBytes: (length) => primitives.randomBytes(length),
      sha256: (data) => primitives.sha256(data),
    }),
    strength,
    sha256: (data) => primitives.sha256(data),
    constantTimeEquals: (left, right) => primitives.constantTimeEquals(left, right),
    // Sin token ni cuerpo: solo el motivo y la IP (un intento fallido no puede auditarse en la base de datos).
    onRejected: ({ reason, ip }) => {
      logger.warn({ reason, ip }, 'first setup request rejected');
    },
  });
  const outboxWorker = new OutboxWorker({
    organizations: organizationLister,
    repository: new PgOutboxRepository(uow),
    scope,
    handlers: outboxHandlers,
    ids,
    clock,
    logger,
  });
  // Barrido de segundos factores pendientes: encola los avisos vencidos (misma transacción que la marca
  // `pending_notice_at`) ANTES de cada pasada del trabajador, que los entrega. Corre solo con el sondeo
  // (`OUTBOX_WORKER_ENABLED`) y, aunque falle, no impide que el trabajador publique lo ya encolado.
  const enqueuePendingTotpNotices = new EnqueuePendingTotpNotices({
    organizations: organizationLister,
    store: new PgPendingTotpNoticeStore(uow),
    scope,
    ids,
    clock,
  });
  const outboxPassRunner = {
    async runOnce(runOptions: OutboxRunOptions = {}) {
      try {
        const sweep = await enqueuePendingTotpNotices.executeIfDue(
          runOptions.isStopping === undefined ? {} : { isStopping: runOptions.isStopping },
        );
        if (sweep !== null && sweep.enqueued > 0) {
          logger.info(
            { enqueued: sweep.enqueued, outcome: 'pending_totp_notices_enqueued' },
            'pending totp notices enqueued',
          );
        }
        if (sweep !== null && sweep.failedOrganizations > 0) {
          logger.error(
            {
              failedOrganizations: sweep.failedOrganizations,
              outcome: 'pending_totp_sweep_organization_failed',
            },
            'pending totp sweep failed for some organizations',
          );
        }
      } catch (error) {
        // Solo el nombre del error: el mensaje puede arrastrar datos.
        logger.error(
          {
            outcome: 'pending_totp_sweep_failed',
            errorName: error instanceof Error ? error.name : 'UnknownError',
          },
          'pending totp sweep failed',
        );
      }
      return outboxWorker.runOnce(runOptions);
    },
  };
  const outboxPoller = new OutboxPoller({
    worker: outboxPassRunner,
    logger,
    intervalMs: options.outboxPollIntervalMs ?? DEFAULT_OUTBOX_POLL_INTERVAL_MS,
  });

  return {
    firstRootSetup,
    clock,
    ids,
    outboxHandlers,
    outboxWorker,
    outboxPoller,
    primitives,
    requestContext,
    uow,
    scope,
    sessions,
    authorizer,
    hasher,
    strength,
    listDirectory,
    listManaged,
    readAuditEvents,
    passkeys: new Passkeys({
      context: requestContext,
      uow,
      directory,
      passkeys: passkeyRepository,
      challenges,
      webauthn,
      audit,
      clock,
      mailer,
      reportLost: reportNoticeLost,
    }),
    rotateDataKey: new RotateDataKey({
      context: requestContext,
      uow,
      authorizer,
      audit,
      keys,
      cipher,
    }),
    manageRoles: new ManageRoles({
      context: requestContext,
      uow,
      authorizer,
      directory,
      roles,
      ids,
      audit,
      clock,
    }),
    managePersonRoles: new ManagePersonRoles({
      context: requestContext,
      uow,
      authorizer,
      directory,
      roles,
      ids,
      audit,
    }),
    manageAccounts: new ManageAccounts({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      cipher,
      ids,
      audit,
      clock,
    }),
    manageSavedViews: new ManageSavedViews({
      uow,
      authorizer,
      savedViews: new PgSavedViewRepository(uow),
      ids,
    }),
    manageShares: new ManageShares({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      shares: shareRepository,
      ids,
      audit,
      clock,
    }),
    grantEmergencyAccess: new GrantEmergencyAccess({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      shares: shareRepository,
      // El aviso a quienes gestionan la cuenta sale por el outbox, en la transacción del acceso (ADR 0035).
      notices: (() => {
        const queue = new PgSecurityNoticeQueue(uow);
        return {
          enqueue: ({ userId, occurredAt }) =>
            queue.enqueue({ userId, kind: 'emergency_access', occurredAt }),
        };
      })(),
      ids,
      audit,
      clock,
    }),
    manageAccessRequests: new ManageAccessRequests({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      shares: shareRepository,
      requests: new PgAccessRequestRepository(uow),
      // El aviso a quienes gestionan la cuenta sale por el outbox, en la transacción de la solicitud (ADR 0035).
      notices: (() => {
        const queue = new PgSecurityNoticeQueue(uow);
        return {
          enqueue: ({ userId, occurredAt }) =>
            queue.enqueue({ userId, kind: 'access_request', occurredAt }),
        };
      })(),
      ids,
      audit,
      clock,
    }),
    manageCredentials: new ManageCredentials({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      credentials: new PgVaultCredentialRepository(uow),
      cipher,
      strength: new ZxcvbnPasswordStrengthScorer(),
      audit,
      auditCounter: auditEvents,
      ids,
      clock,
      rotationTasks,
    }),
    getAccountHealth: new GetAccountHealth({
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      health: new PgCredentialHealthReader(uow),
      clock,
    }),
    listRotationTasks: new ListRotationTasks({ uow, authorizer, reader: rotationTasks, clock }),
    getCredentialHealthSummary: new GetCredentialHealthSummary({
      uow,
      authorizer,
      groups: new PgGroupStore(uow),
      health: new PgCredentialHealthReader(uow),
      clock,
    }),
    importCredentials: new ImportCredentials({
      context: requestContext,
      uow,
      authorizer,
      accounts: new PgAccountRepository(uow),
      credentials: new PgVaultCredentialRepository(uow),
      cipher,
      strength: new ZxcvbnPasswordStrengthScorer(),
      audit,
      ids,
      clock,
    }),
    manageTotp: (() => {
      const vaultCredentials = new PgVaultCredentialRepository(uow);
      const totpGenerator = new OtplibTotpGenerator();
      return new ManageTotp({
        context: requestContext,
        uow,
        authorizer,
        accounts: new PgAccountRepository(uow),
        credentials: vaultCredentials,
        totps: new PgTotpRepository(uow),
        cipher,
        generator: totpGenerator,
        // Sin origen remoto (por defecto, también en producción, ADR 0054) el código se genera aquí con el mismo caso de uso que usa el
        // proceso generador; con uno remoto, esta API no descifra semillas para emitir códigos.
        codes:
          options.totpCodeSource ??
          new GenerateTotpCode({
            secrets: {
              currentTotpSecret: (credentialId) =>
                vaultCredentials.currentSecret(credentialId, TOTP_SECRET_FIELD),
            },
            cipher,
            generator: totpGenerator,
          }),
        audit,
        auditCounter: auditEvents,
        ids,
        clock,
        confirmAttempts: new InMemoryTotpConfirmAttemptStore(),
        rotationTasks,
      });
    })(),
    listInboundDirectory: new ListInboundDirectory({
      context: requestContext,
      uow,
      authorizer,
      directory: new PgInboundDirectory(uow),
      users: directory,
    }),
    readInboundCodes: new ReadInboundCodes({
      context: requestContext,
      uow,
      authorizer,
      views: new PgInboundViewReader(uow),
      cipher,
      audit,
      auditCounter: auditEvents,
      clock,
    }),
    revealInboundResets: new RevealInboundResets({
      context: requestContext,
      uow,
      authorizer,
      views: new PgInboundViewReader(uow),
      resets: new PgInboundResetStore(uow),
      cipher,
      audit,
      clock,
    }),
    requestInboundMailDelete: new RequestInboundMailDelete({
      context: requestContext,
      uow,
      authorizer,
      directory,
      requests: new PgMailDeleteRequestStore(uow),
      audit,
    }),
    previewInboundMail: new PreviewInboundMail({
      context: requestContext,
      uow,
      authorizer,
      directory,
      targets: new PgMailDeleteRequestStore(uow),
      previews: new PgMailPreviewRequestStore(uow),
      cipher,
      audit,
      clock,
    }),
    manageInboundConfiguration: new ManageInboundConfiguration({
      context: requestContext,
      uow,
      authorizer,
      configuration: new PgInboundConfigurationRepository(uow),
      ids,
      audit,
      clock,
    }),
    manageInboundSourceConnection: new ManageInboundSourceConnection({
      context: requestContext,
      uow,
      authorizer,
      configuration: new PgInboundConfigurationRepository(uow),
      connections: new PgInboundSourceConnectionRepository(uow),
      cipher,
      audit,
      clock,
    }),
    manageAlertSettings: new ManageAlertSettings({
      context: requestContext,
      uow,
      authorizer,
      settings: new PgAlertSettingsStore(uow),
      audit,
    }),
    manageSmtpSettings: new ManageSmtpSettings({
      context: requestContext,
      uow,
      authorizer,
      settings: smtpSettingsStore,
      cipher,
      sender: new NodemailerSmtpTestSender(outboundHostGuard),
      audit,
      clock,
    }),
    manageAlertRecipients: new ManageAlertRecipients({
      context: requestContext,
      uow,
      authorizer,
      recipients: new PgAlertRecipientStore(uow),
      integrations: new PgIntegrationRepository(uow),
      primitives,
      audit,
      clock,
    }),
    manageTelegramIntegrations: new ManageTelegramIntegrations({
      context: requestContext,
      uow,
      authorizer,
      integrations: new PgIntegrationRepository(uow),
      cipher,
      sender: telegramSender,
      audit,
      clock,
    }),
    manageInboundViewShares: new ManageInboundViewShares({
      context: requestContext,
      uow,
      authorizer,
      shares: new PgInboundViewShareRepository(uow),
      rotations: shareRepository,
      ids,
      audit,
      clock,
    }),
    idempotency: new IdempotencyService({
      scope,
      store: new PgIdempotencyStore(uow),
      primitives,
      clock,
    }),
    // Lo usa el proceso periódico `main.complete-root-transfers.ts` (mismo ensamblaje) y las pruebas.
    completeRootTransfers: new CompleteRootTransfers({
      uow,
      directory,
      store: rootTransferStore,
      finalizer: rootTransferFinalizer,
    }),
    tenantScope: scope,
    manageOidcClients: new ManageOidcClients({
      context: requestContext,
      uow,
      authorizer,
      clients: new PgOidcClientStore(uow),
      cipher,
      random: primitives,
      newId: () => ids.next(),
      audit,
      clock,
    }),
    /** Construye el proveedor OIDC real; solo lo llama el arranque con `OIDC_ENABLED=true` (ADR 0050-0052). */
    createOidc: (settings: OidcWiringSettings) =>
      buildOidcWiring(
        {
          pool,
          scope,
          transactions: uow,
          primitives,
          cipher,
          ids,
          clock,
          sessions,
          authorizer,
          directory,
          signingKeys,
        },
        settings,
      ),
    revokeGrants,
    manageGroups: new ManageGroups({
      context: requestContext,
      uow,
      authorizer,
      directory,
      store: new PgGroupStore(uow),
      audit,
    }),
    manageRootTransfer: new ManageRootTransfer({
      context: requestContext,
      uow,
      authorizer,
      directory,
      store: rootTransferStore,
      finalizer: rootTransferFinalizer,
      clock,
      reauthWindowMs: REAUTH_WINDOW_MS,
    }),
    manageUsers: new ManageUsers({
      context: requestContext,
      uow,
      authorizer,
      directory,
      sessions: sessionRepository,
      invitations,
      // Restablecer factores (AU-13): identidad quita app, llaves y códigos; el aviso sale por el outbox.
      factors: { revokeAllOfUser: (userId, at) => credentials.revokeSecondFactor(userId, at) },
      factorsResetNotices: (() => {
        const queue = new PgSecurityNoticeQueue(uow);
        return {
          enqueue: ({ userId, occurredAt }) =>
            queue.enqueue({ userId, kind: 'factors_reset', occurredAt }),
        };
      })(),
      roles: new RankRoleAdjuster({ roles }),
      sharedBy: {
        listLiveGrantedBy: (userId, now, limit) =>
          shareRepository.listLiveGrantedBy(userId, now, limit),
      },
      // El aviso se escribe en el outbox en la misma transacción del cambio (ADR 0035).
      rankChangeNotices: new PgRankChangeNoticeQueue(uow),
      // La baja retira accesos, reasigna cuentas huérfanas y exige rotar credenciales en su transacción.
      offboarding: new OffboardAccounts({
        reassignment: new ReassignOffboardedAccounts({
          directory,
          accounts: new PgOffboardingAccountStore(uow),
          permissions: new OffboardingPermissionChecker(roles),
        }),
        cleanup: new PgOffboardingAccessCleanup(uow),
        rotation: new PgOffboardingRotationStore(uow),
        clock,
      }),
      offboardingNotices: new PgOffboardingNoticeQueue(uow),
      audit,
      clock,
    }),
    login,
    logout: new Logout({
      context: requestContext,
      uow,
      sessions: sessionRepository,
      audit,
      clock,
    }),
    secondFactor: new SecondFactor({
      context: requestContext,
      uow,
      directory,
      credentials,
      sessions: sessionRepository,
      cipher,
      totp,
      primitives,
      attempts,
      audit,
      clock,
      mailer,
      reportLost: reportNoticeLost,
      securityNotices: new PgSecurityNoticeQueue(uow),
      passkeys: passkeyRepository,
      challenges,
      webauthn,
      tokens: sessions,
    }),
    changePassword: new ChangePassword({
      context: requestContext,
      uow,
      directory,
      credentials,
      sessions: sessionRepository,
      hasher,
      strength,
      attempts,
      audit,
      clock,
    }),
    createInvitation: new CreateInvitation({
      context: requestContext,
      uow,
      authorizer,
      directory,
      roles,
      invitations,
      primitives,
      ids,
      clock,
      audit,
      mailer,
      linkBaseUrl: options.webauthn.origin,
    }),
    listInvitations: new ListInvitations({
      context: requestContext,
      uow,
      authorizer,
      directory,
      invitations,
      clock,
    }),
    resendInvitation: new ResendInvitation({
      context: requestContext,
      uow,
      authorizer,
      directory,
      roles,
      invitations,
      primitives,
      ids,
      clock,
      audit,
      mailer,
      linkBaseUrl: options.webauthn.origin,
    }),
    previewInvitation: new PreviewInvitation({ lookup, primitives, clock }),
    acceptInvitation: new AcceptInvitation({
      directory,
      lookup,
      scope,
      invitations,
      createUser,
      credentials,
      roles,
      sessions,
      hasher,
      strength,
      primitives,
      audit,
      clock,
    }),
    getProfile: new GetProfile({ uow, directory, roles }),
    listMySessions: new ListMySessions({
      context: requestContext,
      uow,
      sessions: sessionRepository,
      clock,
    }),
    revokeMySession: new RevokeMySession({
      context: requestContext,
      uow,
      sessions: sessionRepository,
      audit,
      clock,
    }),
    /** Libera conexiones y borra las DEK de memoria (apagado ordenado). */
    async shutdown(): Promise<void> {
      // Primero el publicador: espera a la pasada en curso antes de cerrar los pools que usa.
      await outboxPoller.stop();
      await login.drain();
      keys.clearCache();
      await Promise.all([pool.end(), independentPool.end()]);
    },
  };
}

export type Container = ReturnType<typeof buildContainer>;
