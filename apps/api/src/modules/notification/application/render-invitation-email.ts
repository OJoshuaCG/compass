import { COMPASS_LOGO, COMPASS_LOGO_CID, type InlineImage } from './compass-logo.js';
import type { EmergencyAlertMessage, InvitationMessage } from './ports/mailer.js';

export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Imágenes incrustadas que el HTML referencia por `cid:`. */
  readonly attachments?: InlineImage[];
}

const COPY = {
  'es-MX': {
    subject: 'Te invitaron a Compass',
    preheader: 'Activa tu cuenta: elige tu contraseña y registra tu segundo factor.',
    eyebrow: 'Invitación',
    heading: 'Te damos la bienvenida a Compass',
    intro: 'Te invitaron a unirte a Compass, la plataforma interna de identidad y accesos.',
    stepsTitle: 'Para activar tu cuenta',
    steps: [
      'Abre el enlace de este mensaje.',
      'Elige tu contraseña.',
      'Registra tu segundo factor de autenticación.',
    ],
    button: 'Aceptar invitación',
    action: 'Abre este enlace para elegir tu contraseña y registrar tu segundo factor:',
    fallback: 'Si el botón no funciona, copia y pega este enlace en tu navegador:',
    expires: (date: string) => `El enlace es de un solo uso y vence el ${date}.`,
    ignore: 'Si no esperabas este mensaje, ignóralo: no se creará ninguna cuenta.',
    footer: 'Mensaje automático de Compass. No respondas a este correo.',
  },
  'en-US': {
    subject: 'You have been invited to Compass',
    preheader: 'Activate your account: choose your password and register your second factor.',
    eyebrow: 'Invitation',
    heading: 'Welcome to Compass',
    intro: 'You have been invited to join Compass, the internal identity and access platform.',
    stepsTitle: 'To activate your account',
    steps: [
      'Open the link in this message.',
      'Choose your password.',
      'Register your second authentication factor.',
    ],
    button: 'Accept invitation',
    action: 'Open this link to choose your password and register your second factor:',
    fallback: 'If the button does not work, copy and paste this link into your browser:',
    expires: (date: string) => `The link is single-use and expires on ${date}.`,
    ignore: 'If you did not expect this message, ignore it: no account will be created.',
    footer: 'Automated message from Compass. Please do not reply to this email.',
  },
} as const;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

/**
 * Enlace de aceptación de una invitación. Lo comparten el correo y la entrega directa a quien invita
 * (`user.invite_link`), para que ambos apunten siempre a la misma pantalla. El token va en el
 * fragmento (`#token=`): el navegador no lo envía al servidor. Se quita la barra final de la base
 * porque el correo recibe `APP_ORIGIN` tal cual y la entrega directa recibe el origen normalizado:
 * sin esto, un `APP_ORIGIN` con barra final daría dos enlaces distintos para el mismo token.
 */
export function buildInvitationLink(baseUrl: string, token: string): string {
  const baseWithoutTrailingSlash = baseUrl.replace(/\/+$/, '');
  return `${baseWithoutTrailingSlash}/invitation#token=${encodeURIComponent(token)}`;
}

// Paleta fija del correo: los clientes de correo no leen los tokens de la interfaz ni respetan el
// tema, así que se repiten aquí (versión clara, con el latón de la marca) como estilos en línea.
const MAIL_COLORS = {
  page: '#f3f5f7',
  card: '#ffffff',
  band: '#131920',
  brand: '#ecc272',
  text: '#131920',
  muted: '#4a5561',
  border: '#dde2e7',
  button: '#dca235',
  onButton: '#1b1407',
  link: '#7a5000',
} as const;

const FONT = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * HTML del correo: tablas y estilos en línea (lo único que los clientes de correo interpretan de forma
 * pareja), 600 px de ancho máximo y un botón con el enlace repetido como texto por si el cliente lo bloquea.
 * Todo texto variable pasa por `escapeHtml`.
 */
function renderInvitationHtml(
  copy: (typeof COPY)[keyof typeof COPY],
  link: string,
  expires: string,
): string {
  const c = MAIL_COLORS;
  const safeLink = escapeHtml(link);
  const steps = copy.steps
    .map(
      (step, index) =>
        `<tr><td style="padding:0 12px 8px 0;vertical-align:top;font:600 14px/22px ${FONT};color:${c.link};">${String(index + 1)}.</td><td style="padding:0 0 8px 0;font:14px/22px ${FONT};color:${c.text};">${escapeHtml(step)}</td></tr>`,
    )
    .join('');
  return [
    '<!doctype html>',
    `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(copy.subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:${c.page};">`,
    // Texto de vista previa de la bandeja: oculto en el cuerpo.
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${c.page};">${escapeHtml(copy.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.page};"><tr><td align="center" style="padding:32px 16px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${c.card};border:1px solid ${c.border};border-radius:8px;">`,
    `<tr><td style="background:${c.band};border-radius:8px 8px 0 0;padding:20px 32px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding:0 12px 0 0;vertical-align:middle;"><img src="cid:${COMPASS_LOGO_CID}" width="40" height="40" alt="" style="display:block;border:0;width:40px;height:40px;"></td><td style="vertical-align:middle;font:700 20px/28px ${FONT};letter-spacing:0.04em;color:${c.brand};">Compass</td></tr></table></td></tr>`,
    `<tr><td style="padding:32px 32px 8px 32px;">`,
    `<p style="margin:0 0 8px 0;font:600 12px/16px ${FONT};letter-spacing:0.08em;text-transform:uppercase;color:${c.link};">${escapeHtml(copy.eyebrow)}</p>`,
    `<h1 style="margin:0 0 16px 0;font:700 24px/32px ${FONT};color:${c.text};">${escapeHtml(copy.heading)}</h1>`,
    `<p style="margin:0 0 24px 0;font:16px/24px ${FONT};color:${c.text};">${escapeHtml(copy.intro)}</p>`,
    `<p style="margin:0 0 8px 0;font:600 14px/22px ${FONT};color:${c.text};">${escapeHtml(copy.stepsTitle)}</p>`,
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;">${steps}</table>`,
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px 0;"><tr><td style="background:${c.button};border-radius:6px;"><a href="${safeLink}" style="display:inline-block;padding:14px 28px;font:600 16px/20px ${FONT};color:${c.onButton};text-decoration:none;">${escapeHtml(copy.button)}</a></td></tr></table>`,
    `<p style="margin:0 0 8px 0;font:14px/22px ${FONT};color:${c.muted};">${escapeHtml(expires)}</p>`,
    `<p style="margin:0 0 24px 0;font:14px/22px ${FONT};color:${c.muted};">${escapeHtml(copy.ignore)}</p>`,
    `<hr style="border:0;border-top:1px solid ${c.border};margin:0 0 16px 0;">`,
    `<p style="margin:0 0 4px 0;font:13px/20px ${FONT};color:${c.muted};">${escapeHtml(copy.fallback)}</p>`,
    `<p style="margin:0 0 24px 0;font:13px/20px ${FONT};word-break:break-all;"><a href="${safeLink}" style="color:${c.link};">${safeLink}</a></p>`,
    '</td></tr>',
    `<tr><td style="padding:16px 32px 24px 32px;border-top:1px solid ${c.border};font:12px/18px ${FONT};color:${c.muted};">${escapeHtml(copy.footer)}</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('\n');
}

/**
 * Cuerpo del correo de invitación. El token viaja en el fragmento del enlace (`#token=`), que el
 * navegador no envía al servidor ni queda en sus registros de acceso. No incluye datos de quien
 * invita ni de la organización: el destinatario solo necesita el enlace.
 */
export function renderInvitationEmail(message: InvitationMessage, baseUrl: string): RenderedEmail {
  const copy = COPY[message.locale];
  const link = buildInvitationLink(baseUrl, message.token);
  const expires = copy.expires(
    new Intl.DateTimeFormat(message.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(message.expiresAt) + ' UTC',
  );
  return {
    subject: copy.subject,
    text: [
      copy.heading,
      '',
      copy.intro,
      '',
      `${copy.stepsTitle}:`,
      ...copy.steps.map((step, index) => `${String(index + 1)}. ${step}`),
      '',
      copy.action,
      link,
      '',
      expires,
      copy.ignore,
      '',
      '--',
      copy.footer,
    ].join('\n'),
    html: renderInvitationHtml(copy, link, expires),
    attachments: [COMPASS_LOGO],
  };
}

const ALERT_COPY = {
  'es-MX': {
    subject: 'Alerta de seguridad: se usó un código de emergencia de la Raíz',
    body: (when: string) =>
      `Se usó un código de emergencia de la persona Raíz el ${when}. Su segundo factor quedó restablecido y debe registrar uno nuevo. Si no esperabas este aviso, revisa de inmediato la auditoría de la organización.`,
  },
  'en-US': {
    subject: 'Security alert: a Root emergency code was used',
    body: (when: string) =>
      `A Root emergency code was used on ${when}. Their second factor was reset and they must register a new one. If you did not expect this notice, review the organization audit trail immediately.`,
  },
} as const;

/** Aviso a los Administradores: dice qué pasó y cuándo, nunca quién ni desde dónde (no hay secretos). */
export function renderEmergencyAlertEmail(message: EmergencyAlertMessage): RenderedEmail {
  const copy = ALERT_COPY[message.locale];
  const when =
    new Intl.DateTimeFormat(message.locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(message.usedAt) + ' UTC';
  const body = copy.body(when);
  return { subject: copy.subject, text: body, html: `<p>${escapeHtml(body)}</p>` };
}
