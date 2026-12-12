/**
 * Entrega los avisos de seguridad (eventos críticos) a los destinatarios vinculados por Telegram (COD-25,
 * ADR 0047). Corre dentro del trabajador del outbox (ADR 0035), en la transacción del evento y con su
 * organización fijada por RLS. El outbox entrega AL MENOS una vez: el acuse es por (evento, persona) y el
 * reintento solo reenvía a quien faltó. Entre un aviso duplicado y uno perdido se elige el duplicado.
 *
 * Invariantes de seguridad
 * - Solo llega a quien vinculó su propio chat, eligió ese evento, sigue activa, es de rango Administrador o
 *   superior y conserva HOY el permiso `alerts.security.manage` (lo decide el motor de acceso, no el rango). El chat sale únicamente del almacén de destinatarios y viaja solo al adaptador.
 * - El token se descifra solo aquí, en memoria, y el búfer en claro se borra. Nada del contenido del evento, del
 *   token, de los chats ni de la respuesta de Telegram se escribe en un registro o en un error: el texto sale de
 *   plantillas fijas por código.
 * - Sin destinatarios no hay a quién avisar: el evento se da por atendido (la Raíz ya lo recibe por su propio
 *   canal). Con destinatarios pero sin bot activo o sin token, o con el token rechazado, o si el aviso no llegó a
 *   NADIE, el evento va a cuarentena para que la Raíz se entere por `events_quarantined`: un canal roto no se
 *   calla. Un chat rechazado (la persona bloqueó el bot) se omite sin frenar a los demás.
 */
import type { OrganizationId, Rank, UserId } from '../../../shared/kernel/index.js';
import type { SecretCipher } from '../../crypto/index.js';
import { isSecurityAlertEventCode } from '../domain/alert-recipient.js';
import {
  InfrastructureAlertDeliveryError,
  InfrastructureAlertPayloadError,
  buildInfrastructureAlertText,
  parseInfrastructureAlertPayload,
} from '../domain/infrastructure-alert.js';
import { integrationSecretContext } from '../domain/integration-secret-context.js';
import { SECURITY_ALERT_HEADING, securityAlertTelegramKey } from '../domain/security-alert.js';
import type { AlertRecipientStore } from './ports/alert-recipient-store.js';
import type { IntegrationRepository } from './ports/integration-repository.js';
import type { TelegramSender } from './ports/telegram-sender.js';

const BOT_TOKEN_FIELD = 'bot_token';

/** Acuses de entrega del outbox; la clave de destino la arma el dominio. */
export interface SecurityAlertDeliveries {
  wasDelivered(eventId: string, destinationKey: string): Promise<boolean>;
  markDelivered(eventId: string, destinationKey: string): Promise<void>;
}

/** Si la persona conserva hoy el permiso de recibir avisos de seguridad (lo decide el motor de acceso). */
export interface SecurityAlertPermission {
  holdsPermission(userId: UserId, rank: Rank): Promise<boolean>;
}

export interface NotifySecurityAlertDeps {
  readonly recipients: Pick<AlertRecipientStore, 'listLinkedForEvent'>;
  readonly permission: SecurityAlertPermission;
  readonly integrations: Pick<IntegrationRepository, 'findActiveByKind' | 'findSecret'>;
  readonly cipher: Pick<SecretCipher, 'decrypt'>;
  readonly sender: TelegramSender;
  readonly deliveries: SecurityAlertDeliveries;
}

export interface SecurityAlertEvent {
  /** Id del evento del outbox: es la clave de idempotencia. */
  readonly eventId: string;
  /** Organización del evento: es parte del contexto de cifrado del token. */
  readonly organizationId: OrganizationId;
  /** Contenido sin validar (viene de una columna jsonb). */
  readonly payload: unknown;
}

export class NotifySecurityAlert {
  constructor(private readonly deps: NotifySecurityAlertDeps) {}

  async handle(event: SecurityAlertEvent): Promise<void> {
    const { recipients, integrations, cipher, sender, deliveries } = this.deps;
    const alert = parseInfrastructureAlertPayload(event.payload);
    // Un código que no es un evento crítico no debería llegar aquí: se manda a cuarentena para verlo.
    if (!isSecurityAlertEventCode(alert.code)) throw new InfrastructureAlertPayloadError();

    const linked = await recipients.listLinkedForEvent(alert.code);
    // Quien perdió el permiso por un cambio de roles sigue vinculado hasta que se dé de baja: no se le avisa.
    const targets: (typeof linked)[number][] = [];
    for (const recipient of linked) {
      if (await this.deps.permission.holdsPermission(recipient.userId, recipient.rank)) {
        targets.push(recipient);
      }
    }
    if (targets.length === 0) return;
    const channel = await integrations.findActiveByKind('telegram_security');
    const stored =
      channel === null || !channel.hasBotToken
        ? null
        : await integrations.findSecret(channel.id, BOT_TOKEN_FIELD);
    if (channel === null || stored === null) {
      // Hay personas esperando el aviso y el canal no existe: configuración que una persona debe corregir.
      throw new InfrastructureAlertDeliveryError('INTEGRATIONS.ALERT_CONFIG_INVALID', false);
    }

    const opened = await cipher.decrypt(
      integrationSecretContext(
        event.organizationId,
        channel.id,
        BOT_TOKEN_FIELD,
        stored.secretVersion,
      ),
      stored.encrypted,
    );
    // Puede ser una falla pasajera del servicio de llaves: se reintenta dentro del tope del outbox.
    if (!opened.ok) {
      throw new InfrastructureAlertDeliveryError('INTEGRATIONS.ALERT_SECRET_UNAVAILABLE', true);
    }
    const botToken = new TextDecoder().decode(opened.value);
    opened.value.fill(0);

    const text = buildInfrastructureAlertText(alert, SECURITY_ALERT_HEADING);
    let hasRetryableFailure = false;
    let reachedCount = 0;
    for (const target of targets) {
      const destinationKey = securityAlertTelegramKey(target.userId);
      if (await deliveries.wasDelivered(event.eventId, destinationKey)) {
        reachedCount += 1;
        continue;
      }
      const result = await sender.send({ botToken, chatId: target.chatId, text });
      if (result.ok) {
        // Se anota de inmediato, por persona: si otra falla, esta no se repite en el reintento.
        await deliveries.markDelivered(event.eventId, destinationKey);
        reachedCount += 1;
      } else if (result.code === 'CREDENTIALS_REJECTED') {
        // El token ya no sirve para nadie: reintentar no lo arregla, una persona debe reintroducirlo.
        throw new InfrastructureAlertDeliveryError('INTEGRATIONS.ALERT_SEND_FAILED', false);
      } else if (result.retryable) {
        hasRetryableFailure = true;
      }
      // `CHAT_REJECTED`: esa persona bloqueó el bot o borró el chat; no frena a las demás.
    }
    if (hasRetryableFailure) {
      throw new InfrastructureAlertDeliveryError('INTEGRATIONS.ALERT_SEND_FAILED', true);
    }
    // Solo quedan fallas permanentes de chat: si el aviso no llegó a nadie, la Raíz debe enterarse.
    if (reachedCount === 0) {
      throw new InfrastructureAlertDeliveryError('INTEGRATIONS.ALERT_SEND_FAILED', false);
    }
  }
}
