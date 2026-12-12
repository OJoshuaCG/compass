import type { SecurityNoticeKind, SecurityNoticeMessage } from './ports/mailer.js';
import type { RenderedEmail } from './render-invitation-email.js';

/**
 * `action` reemplaza la frase final genérica («si fuiste tú…, cambia tu contraseña») cuando no tiene sentido: por
 * ejemplo, en el aviso de acceso de emergencia quien lo recibe no hizo nada que reconocer ni cambiar.
 */
type NoticeCopy = { readonly subject: string; readonly what: string; readonly action?: string };

const COPY: Record<SecurityNoticeMessage['locale'], Record<SecurityNoticeKind, NoticeCopy>> = {
  'es-MX': {
    recovery_code_used: {
      subject: 'Se usó un código de recuperación en tu cuenta',
      what: 'Se usó uno de tus códigos de recuperación para completar un inicio de sesión.',
    },
    passkey_added: {
      subject: 'Se agregó una llave de acceso a tu cuenta',
      what: 'Se registró una llave de acceso nueva en tu cuenta.',
    },
    passkey_removed: {
      subject: 'Se quitó una llave de acceso de tu cuenta',
      what: 'Se quitó una de las llaves de acceso de tu cuenta.',
    },
    totp_removed: {
      subject: 'Se quitó la app de autenticación de tu cuenta',
      what: 'Se quitó la app de autenticación (segundo factor) de tu cuenta de acceso.',
    },
    new_device: {
      subject: 'Iniciaste sesión desde un navegador nuevo',
      what: 'Se inició sesión en tu cuenta desde un navegador que no habíamos visto antes.',
    },
    emergency_access: {
      subject: 'Alguien usó el acceso de emergencia en una cuenta que gestionas',
      what: 'Una persona con el permiso de acceso de emergencia se concedió acceso de lectura (VIEW) por 1 hora a una cuenta que gestionas.',
      action: 'Si no lo esperabas, avisa de inmediato a la Raíz o a un Administrador.',
    },
    access_request: {
      subject: 'Hay una solicitud de acceso temporal a una cuenta que gestionas',
      what: 'Una persona pidió acceso temporal a una cuenta que gestionas. La solicitud espera tu decisión en «Solicitudes de acceso».',
      action: 'Si no la esperabas, recházala o consulta a la Raíz o a un Administrador.',
    },
    factors_reset: {
      subject: 'Se restablecieron tus factores de acceso',
      what: 'Tu responsable o la Raíz restableció tus factores de acceso. Inicia sesión con tu contraseña y registra uno nuevo; conservas tus cuentas compartidas.',
    },
  },
  'en-US': {
    recovery_code_used: {
      subject: 'A recovery code was used on your account',
      what: 'One of your recovery codes was used to complete a sign-in.',
    },
    passkey_added: {
      subject: 'A passkey was added to your account',
      what: 'A new passkey was registered on your account.',
    },
    passkey_removed: {
      subject: 'A passkey was removed from your account',
      what: 'One of the passkeys on your account was removed.',
    },
    totp_removed: {
      subject: 'The authenticator app was removed from your account',
      what: 'The authenticator app (second factor) was removed from your sign-in account.',
    },
    new_device: {
      subject: 'You signed in from a new browser',
      what: 'Your account was signed in from a browser we had not seen before.',
    },
    emergency_access: {
      subject: 'Someone used emergency access on an account you manage',
      what: 'A person with the emergency access permission granted themselves read access (VIEW) for 1 hour to an account you manage.',
      action: 'If you did not expect it, tell the Root or an Administrator right away.',
    },
    access_request: {
      subject: 'There is a temporary access request for an account you manage',
      what: 'A person asked for temporary access to an account you manage. The request is waiting for your decision under "Access requests".',
      action: 'If you did not expect it, deny it or ask the Root or an Administrator.',
    },
    factors_reset: {
      subject: 'Your sign-in factors were reset',
      what: 'Your manager or the Root reset your sign-in factors. Sign in with your password and register a new one; you keep your shared accounts.',
    },
  },
};

const ACTION_COPY = {
  'es-MX': {
    when: (date: string) => `Ocurrió el ${date}.`,
    action:
      'Si fuiste tú, no tienes que hacer nada. Si no lo reconoces, cambia tu contraseña y avisa de inmediato a un Administrador.',
  },
  'en-US': {
    when: (date: string) => `It happened on ${date}.`,
    action:
      'If it was you, you do not need to do anything. If you do not recognize it, change your password and tell an Administrator right away.',
  },
} as const;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

/**
 * Aviso a la persona de un cambio en sus factores. Dice qué pasó y cuándo; no incluye dispositivo,
 * dirección de red ni enlaces (un correo de seguridad con enlaces se imita fácilmente).
 */
export function renderSecurityNoticeEmail(message: SecurityNoticeMessage): RenderedEmail {
  const copy = COPY[message.locale][message.kind];
  const actionCopy = ACTION_COPY[message.locale];
  const closing = copy.action ?? actionCopy.action;
  const when = actionCopy.when(
    new Intl.DateTimeFormat(message.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(message.occurredAt) + ' UTC',
  );
  return {
    subject: copy.subject,
    text: [copy.what, when, '', closing].join('\n'),
    html: [copy.what, when, closing].map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
  };
}
