import { useQuery } from '@tanstack/react-query';

import { fetchSecurityRecipients, integrationsKeys } from '../api/integrations-api';

/**
 * Lista de destinatarios de los avisos de seguridad. «Mi Telegram» y «Destinatarios» la comparten (misma
 * clave, una sola petición). Solo trae nombres, estados y eventos: ni el chat ni el código de vinculación.
 */
export function useSecurityRecipients() {
  return useQuery({
    queryKey: integrationsKeys.securityRecipients(),
    queryFn: ({ signal }) => fetchSecurityRecipients(signal),
    staleTime: 0,
  });
}
