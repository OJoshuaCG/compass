import { useQuery } from '@tanstack/react-query';

import { accountsKeys, fetchAccountTags, fetchInventoryTags } from '../api/accounts-api';

/** De dónde salen las etiquetas: las cuentas con acceso propio o todo el inventario. */
export type AccountTagsScope = 'mine' | 'inventory';

/**
 * Etiquetas en uso para el filtro y las sugerencias. El servidor las filtra por acceso efectivo (o
 * por el permiso del inventario); la pantalla nunca calcula sugerencias a partir de cuentas ajenas.
 */
export function useAccountTags(scope: AccountTagsScope = 'mine') {
  return useQuery({
    queryKey: scope === 'mine' ? accountsKeys.tags() : accountsKeys.inventoryTags(),
    queryFn: ({ signal }) =>
      scope === 'mine' ? fetchAccountTags(signal) : fetchInventoryTags(signal),
  });
}
