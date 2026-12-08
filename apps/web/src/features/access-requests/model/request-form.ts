import {
  ACCESS_REQUEST_REASON_MAX_LENGTH,
  ACCESS_REQUEST_REASON_MIN_LENGTH,
  type CreateAccessRequest,
  type ShareLevel,
} from '@iam/contracts';

/** Duraciones que ofrece el formulario, en minutos. El servidor acepta cualquier valor de 15 a 480. */
export const DURATION_OPTIONS_MINUTES = [15, 60, 240, 480] as const;

/** Nivel con el que arranca el formulario: el menor privilegio, para no pedir de más por descuido. */
export const DEFAULT_REQUEST_LEVEL: ShareLevel = 'USE';

/** Duración con la que arranca el formulario: una hora cubre la mayoría de las consultas puntuales. */
export const DEFAULT_REQUEST_DURATION_MINUTES = 60;

const UUID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const BARE_UUID = new RegExp(`^${UUID_PATTERN}$`);
const ACCOUNT_PATH_UUID = new RegExp(`/accounts/(${UUID_PATTERN})(?![0-9a-fA-F-])`);

/**
 * Saca el identificador de la cuenta de lo que la persona pegó: el identificador solo o un enlace
 * que contenga `/accounts/<uuid>`. Es una función pura y no consulta nada: el servidor decide si la
 * cuenta existe y si se puede pedir.
 */
export function extractAccountId(input: string): string | undefined {
  const text = input.trim();
  if (BARE_UUID.test(text)) return text.toLowerCase();
  const fromLink = ACCOUNT_PATH_UUID.exec(text)?.[1];
  return fromLink?.toLowerCase();
}

export type RequestFormValues = {
  accountText: string;
  level: ShareLevel;
  durationMinutes: number;
  reason: string;
};

export type RequestFormError = 'accountInvalid' | 'reasonInvalid';

export type RequestFormResult =
  { ok: true; request: CreateAccessRequest } | { ok: false; error: RequestFormError };

/** Arma el cuerpo de `POST /access-requests`; el motivo se recorta igual que lo valida el servidor. */
export function buildAccessRequest(values: RequestFormValues): RequestFormResult {
  const accountId = extractAccountId(values.accountText);
  if (accountId === undefined) return { ok: false, error: 'accountInvalid' };
  const reason = values.reason.trim();
  const isReasonLengthValid =
    reason.length >= ACCESS_REQUEST_REASON_MIN_LENGTH &&
    reason.length <= ACCESS_REQUEST_REASON_MAX_LENGTH;
  if (!isReasonLengthValid) return { ok: false, error: 'reasonInvalid' };
  return {
    ok: true,
    request: {
      accountId,
      level: values.level,
      reason,
      durationMinutes: values.durationMinutes,
    },
  };
}
