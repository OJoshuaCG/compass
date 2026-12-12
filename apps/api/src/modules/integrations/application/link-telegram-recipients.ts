/**
 * Vincula los chats de Telegram de los destinatarios de los avisos de seguridad (COD-25, ADR 0047). Lo corre un
 * comando periódico (consulta periódica al bot, sin webhook: decisión del dueño del 2026-12-02).
 *
 * Por organización con alguien esperando su código y con bot de seguridad activo: lee lo que escribieron al
 * bot, y por cada `/start <código>` válido vincula ese chat a QUIEN generó el código. Después confirma lo leído
 * a Telegram para no volver a recibirlo.
 *
 * Invariantes de seguridad
 * - El chat solo se vincula con el código de un solo uso que la persona generó (se compara su huella): nadie
 *   puede apuntar los avisos a un chat que su dueña no confirmó. Un código caducado, ya usado o de una persona
 *   que dejó de estar activa no vincula; un chat ya vinculado a otra persona no se roba.
 * - Solo se leen chats PRIVADOS (lo garantiza el adaptador): un grupo no puede vincularse.
 * - El texto que no es un código se ignora sin responder: el bot no sirve de espejo ni confirma si un código
 *   existe. Ni el token, ni los chats, ni los textos, ni la respuesta de Telegram se registran.
 * - Vincular y auditar van en la misma transacción. Todo lo que sale a Telegram (el mensaje de confirmación a quien
 *   vinculó y el acuse de lo leído) va DESPUÉS de guardar y fuera de la transacción: si algo fallara, lo leído se
 *   vuelve a entregar y se ignora (el código ya se consumió), y ninguna llamada de red retiene la transacción.
 */
import type { Clock, IdGenerator, OrganizationId, UserId } from '../../../shared/kernel/index.js';
import type { AuditLog } from '../../audit/index.js';
import type { CryptoPrimitives, SecretCipher } from '../../crypto/index.js';
import type { TenantScope } from '../../organization/index.js';
import { LINK_CONFIRMATION_TEXT, parseLinkCodeMessage } from '../domain/alert-recipient.js';
import { integrationSecretContext } from '../domain/integration-secret-context.js';
import type { AlertRecipientStore } from './ports/alert-recipient-store.js';
import type { IntegrationRepository } from './ports/integration-repository.js';
import { recordOrThrow } from './record-or-throw.js';
import type { TelegramSender } from './ports/telegram-sender.js';
import type { TelegramUpdatesReader } from './ports/telegram-updates-reader.js';

const BOT_TOKEN_FIELD = 'bot_token';
const AUDIT_TARGET_TYPE = 'user';

export interface LinkTelegramRecipientsDeps {
  readonly organizations: { listIds(): Promise<readonly OrganizationId[]> };
  readonly scope: TenantScope;
  readonly recipients: AlertRecipientStore;
  readonly integrations: Pick<IntegrationRepository, 'findActiveByKind' | 'findSecret'>;
  readonly cipher: Pick<SecretCipher, 'decrypt'>;
  readonly primitives: Pick<CryptoPrimitives, 'sha256'>;
  readonly updates: TelegramUpdatesReader;
  readonly sender: TelegramSender;
  readonly audit: AuditLog;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface LinkRecipientsFailure {
  readonly organizationId: OrganizationId;
  /** Nombre del error y su código estable, nunca el mensaje (puede traer datos). */
  readonly reason: string;
}

export interface LinkRecipientsSummary {
  readonly organizations: number;
  /** Organizaciones donde se consultó al bot. */
  readonly polled: number;
  readonly linked: number;
  readonly failedOrganizations: readonly LinkRecipientsFailure[];
}

/** Lo que dejó una organización: lo vinculado y lo que hay que confirmar a Telegram al terminar. */
interface OrganizationOutcome {
  readonly polled: boolean;
  readonly linked: number;
  /** Chats a los que hay que confirmar el vínculo, ya guardado, al terminar la transacción. */
  readonly confirmations: readonly { readonly botToken: string; readonly chatId: string }[];
  readonly acknowledge: { readonly botToken: string; readonly lastUpdateId: number } | null;
}

const NOTHING_TO_DO: OrganizationOutcome = {
  polled: false,
  linked: 0,
  confirmations: [],
  acknowledge: null,
};

/** Fallo estable al consultar el bot: lleva solo el código del adaptador. */
class TelegramPollError extends Error {
  constructor(readonly code: string) {
    super('Telegram updates could not be read');
    this.name = 'TelegramPollError';
  }
}

export class LinkTelegramRecipients {
  constructor(private readonly deps: LinkTelegramRecipientsDeps) {}

  async execute(): Promise<LinkRecipientsSummary> {
    const organizationIds = await this.deps.organizations.listIds();
    const failedOrganizations: LinkRecipientsFailure[] = [];
    let polled = 0;
    let linked = 0;
    for (const organizationId of organizationIds) {
      try {
        const outcome = await this.linkOrganization(organizationId);
        if (outcome.polled) polled += 1;
        linked += outcome.linked;
        // Fuera de la transacción y solo tras guardar. La confirmación a la persona es cortesía: el vínculo ya
        // quedó guardado aunque Telegram no la entregue.
        for (const confirmation of outcome.confirmations) {
          await this.deps.sender.send({ ...confirmation, text: LINK_CONFIRMATION_TEXT });
        }
        if (outcome.acknowledge !== null) {
          const acknowledged = await this.deps.updates.acknowledge(
            outcome.acknowledge.botToken,
            outcome.acknowledge.lastUpdateId,
          );
          // Sin acuse, Telegram sigue reentregando lo mismo: se hace visible en el código de salida.
          if (!acknowledged.ok) {
            failedOrganizations.push({ organizationId, reason: 'TelegramAcknowledgeFailed' });
          }
        }
      } catch (error) {
        // Una organización con problemas no debe impedir atender a las demás.
        failedOrganizations.push({ organizationId, reason: describeFailure(error) });
      }
    }
    return { organizations: organizationIds.length, polled, linked, failedOrganizations };
  }

  private linkOrganization(organizationId: OrganizationId): Promise<OrganizationOutcome> {
    const { scope, recipients, integrations, cipher, updates, ids, clock } = this.deps;
    return scope.runAs(
      { organizationId, actorId: null, requestId: ids.next() },
      async (): Promise<OrganizationOutcome> => {
        const now = clock.now();
        if (!(await recipients.hasPendingLink(now))) return NOTHING_TO_DO;
        const channel = await integrations.findActiveByKind('telegram_security');
        if (channel === null || !channel.hasBotToken) return NOTHING_TO_DO;
        const stored = await integrations.findSecret(channel.id, BOT_TOKEN_FIELD);
        if (stored === null) return NOTHING_TO_DO;

        const opened = await cipher.decrypt(
          integrationSecretContext(
            organizationId,
            channel.id,
            BOT_TOKEN_FIELD,
            stored.secretVersion,
          ),
          stored.encrypted,
        );
        // Un token que no se abre es un fallo del servicio de llaves: se LANZA y la organización se reporta.
        if (!opened.ok) throw opened.error;
        const botToken = new TextDecoder().decode(opened.value);
        opened.value.fill(0);

        const fetched = await updates.fetchUpdates(botToken);
        if (!fetched.ok) throw new TelegramPollError(fetched.code);

        const confirmations: { botToken: string; chatId: string }[] = [];
        for (const message of fetched.messages) {
          if (await this.linkFromMessage(message.text, message.chatId, now)) {
            confirmations.push({ botToken, chatId: message.chatId });
          }
        }
        return {
          polled: true,
          linked: confirmations.length,
          confirmations,
          acknowledge:
            fetched.lastUpdateId === null ? null : { botToken, lastUpdateId: fetched.lastUpdateId },
        };
      },
    );
  }

  /** Vincula si el texto es un código válido; devuelve si vinculó. Todo lo demás se ignora en silencio. */
  private async linkFromMessage(text: string, chatId: string, now: Date): Promise<boolean> {
    const { recipients, primitives, audit, ids } = this.deps;
    const code = parseLinkCodeMessage(text);
    if (code === null) return false;

    const userId = await recipients.completeLink(
      primitives.sha256(new TextEncoder().encode(code)),
      chatId,
      now,
    );
    if (userId === null) return false;

    await recordOrThrow(audit, {
      action: 'integration.recipient_linked',
      // La persona misma es quien actúa: probó ser dueña del código y del chat.
      actorId: userId as UserId,
      targetType: AUDIT_TARGET_TYPE,
      targetId: userId,
      outcome: 'success',
      reasonCode: null,
      ip: null,
      requestId: ids.next(),
      metadata: {},
    });
    return true;
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof TelegramPollError) return `${error.name}:${error.code}`;
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? `${error.name}:${code}` : error.name;
  }
  return 'UnknownError';
}
