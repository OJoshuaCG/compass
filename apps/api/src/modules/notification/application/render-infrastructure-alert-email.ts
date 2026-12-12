import type { InfrastructureAlertMessage } from './ports/mailer.js';
import type { RenderedEmail } from './render-invitation-email.js';
import { escapeHtml } from './sanitize-display-name.js';

type Locale = InfrastructureAlertMessage['locale'];
type AlertCode = InfrastructureAlertMessage['code'];

const COPY: Readonly<
  Record<
    Locale,
    {
      subject: string;
      what: Record<AlertCode, string>;
      when: (date: string) => string;
      action: string;
    }
  >
> = {
  'es-MX': {
    subject: 'Alerta de infraestructura de Compass',
    what: {
      service_unhealthy: 'Un servicio de la plataforma no está respondiendo con normalidad.',
      job_failed: 'Una tarea programada de la plataforma falló y requiere atención.',
      events_quarantined: 'Hay eventos internos en cuarentena que requieren revisión.',
      audit_chain_broken:
        'Se detectó una ruptura en la cadena de auditoría. Revisa de inmediato la integridad de la bitácora.',
      login_failures_spike: 'Hay un pico de intentos de inicio de sesión fallidos.',
      denials_spike: 'Hay un pico de acciones negadas por falta de permiso.',
      clock_skew:
        'El reloj del servidor se desfasó más de 2 segundos respecto al de la base de datos.',
      rotations_overdue: 'Hay tareas de rotación de credenciales vencidas sin cerrar.',
      emergency_access_granted:
        'Alguien se concedió acceso de emergencia a una cuenta. Revisa la auditoría.',
      totp_exported:
        'Se exportó el secreto de un segundo factor guardado en la bóveda. Revisa la auditoría.',
      root_transfer: 'Hubo un movimiento en la transferencia de la Raíz. Revisa la auditoría.',
      emergency_code_used:
        'Se usó un código de emergencia de la Raíz. Revisa la auditoría de inmediato.',
      reveal_limit_exceeded:
        'Una persona superó el límite de revelaciones por hora. Revisa la auditoría.',
    },
    when: (date) => `Ocurrió el ${date}.`,
    action:
      'Revisa los registros del servidor o avisa a quien opera la plataforma. Por seguridad, este correo no incluye detalles técnicos.',
  },
  'en-US': {
    subject: 'Compass infrastructure alert',
    what: {
      service_unhealthy: 'A platform service is not responding normally.',
      job_failed: 'A scheduled platform job failed and needs attention.',
      events_quarantined: 'Some internal events are quarantined and need review.',
      audit_chain_broken:
        'A break in the audit chain was detected. Check the integrity of the audit log right away.',
      login_failures_spike: 'There is a spike in failed sign-in attempts.',
      denials_spike: 'There is a spike in actions denied for lack of permission.',
      clock_skew: 'The server clock drifted more than 2 seconds from the database clock.',
      rotations_overdue: 'There are overdue credential rotation tasks that are still open.',
      emergency_access_granted:
        'Someone granted themselves emergency access to an account. Review the audit log.',
      totp_exported:
        'A second-factor secret stored in the vault was exported. Review the audit log.',
      root_transfer: 'There was activity in the Root transfer. Review the audit log.',
      emergency_code_used: 'A Root emergency code was used. Review the audit log right away.',
      reveal_limit_exceeded: 'A person exceeded the hourly reveal limit. Review the audit log.',
    },
    when: (date) => `It happened on ${date}.`,
    action:
      'Check the server logs or tell whoever operates the platform. For safety, this email does not include technical details.',
  },
};

/**
 * Alerta de infraestructura a la Raíz. Solo texto fijo por código y la hora en UTC: sin enlaces (un correo
 * de alerta con enlaces se imita fácilmente) ni nada que venga del evento.
 */
export function renderInfrastructureAlertEmail(message: InfrastructureAlertMessage): RenderedEmail {
  const copy = COPY[message.locale];
  const formattedDate =
    new Intl.DateTimeFormat(message.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(message.occurredAt) + ' UTC';
  const lines: string[] = [copy.what[message.code], copy.when(formattedDate)];
  return {
    subject: copy.subject,
    text: [...lines, '', copy.action].join('\n'),
    html: [...lines, copy.action].map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
  };
}
