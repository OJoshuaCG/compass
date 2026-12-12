/**
 * Nombre del campo cifrado donde se guarda el URI `otpauth://` del segundo factor. Forma parte del contexto
 * autenticado del cifrado (AAD): quien lo escribe y quien lo lee, en procesos distintos, deben coincidir.
 */
export const TOTP_SECRET_FIELD = 'totp_uri';
