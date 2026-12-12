import {
  SECURITY_ALERT_EVENT_CODE_VALUES,
  type SecurityAlertEventCodeValue,
  type SecurityRecipient,
} from '@iam/contracts';

/** Los eventos críticos que pueden avisarse, en el orden en que se muestran. */
export const SECURITY_EVENT_CODES: readonly SecurityAlertEventCodeValue[] =
  SECURITY_ALERT_EVENT_CODE_VALUES;

/** La fila de quien consulta; el servidor la marca con `isSelf`. */
export function findSelfRecipient(
  recipients: readonly SecurityRecipient[],
): SecurityRecipient | undefined {
  return recipients.find((recipient) => recipient.isSelf);
}

/** Una persona dada de baja vuelve a verse como «sin vincular»: ya no recibe nada ni edita eventos. */
export function isActiveRecipient(recipient: SecurityRecipient | undefined): boolean {
  return recipient !== undefined && recipient.status !== 'unlinked';
}

/** Marca o desmarca un evento conservando el orden canónico. */
export function toggleEventCode(
  selected: readonly SecurityAlertEventCodeValue[],
  code: SecurityAlertEventCodeValue,
  isChecked: boolean,
): SecurityAlertEventCodeValue[] {
  const next = new Set(selected);
  if (isChecked) next.add(code);
  else next.delete(code);
  return SECURITY_EVENT_CODES.filter((eventCode) => next.has(eventCode));
}

/** Hora corta («14:05») en el idioma y la zona de la persona; con una zona inválida usa la del navegador. */
export function formatClockTime(iso: string, locale: string, timeZone: string | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      timeStyle: 'short',
      ...(timeZone === undefined ? {} : { timeZone }),
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date);
  }
}
