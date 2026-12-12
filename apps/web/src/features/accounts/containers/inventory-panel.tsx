import type { AccountListItem, Platform } from '@iam/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMe, usePermission } from '../../../shared/auth';
import { useErrorMessage } from '../../../shared/i18n';
import { accountsKeys, fetchInventoryPage } from '../api/accounts-api';
import { AccountsTable } from '../ui/accounts-table';
import { AccountsToolbar } from '../ui/accounts-toolbar';

import { EmergencyAccessDialog } from './emergency-access-dialog';

import { useAccountListTable } from './use-account-list-table';
import { useAccountTags } from './use-account-tags';

export type InventoryPanelProps = {
  platforms: readonly Platform[];
  /** Tras conceder el acceso de emergencia: el padre avisa y recarga los listados (la cuenta pasa a «Mis cuentas»). */
  onEmergencyAccessGranted?: ((message: string) => void) | undefined;
};

/**
 * Inventario de la organización (`vault.inventory.read`): metadatos de todas las cuentas activas,
 * con búsqueda y filtro por etiqueta, sin enlaces, acciones ni filtros rápidos. Ver una cuenta aquí
 * no da acceso a ella: el detalle y los secretos siguen exigiendo una compartición.
 */
export function InventoryPanel({ platforms, onEmergencyAccessGranted }: InventoryPanelProps) {
  const { t } = useTranslation('accounts');
  const errorMessage = useErrorMessage();
  const timeZone = useMe()?.user.timezone;
  const canRequestEmergencyAccess = usePermission('vault.emergency_access');
  const [emergencyTarget, setEmergencyTarget] = useState<AccountListItem | null>(null);

  const table = useAccountListTable({
    queryKey: accountsKeys.inventory(),
    fetchPage: fetchInventoryPage,
  });
  const tagsQuery = useAccountTags('inventory');

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">{t('inventory.description')}</p>
      <AccountsTable
        variant="inventory"
        accounts={table.rows}
        platforms={platforms}
        status={table.status}
        errorMessage={errorMessage(table.error)}
        onRetry={table.retry}
        canEdit={() => false}
        canArchive={() => false}
        onEdit={() => undefined}
        onArchive={() => undefined}
        onEmergencyAccess={canRequestEmergencyAccess ? setEmergencyTarget : undefined}
        refreshing={table.refreshing}
        paging={table}
        hasActiveFilters={table.hasActiveFilters}
        onClearFilters={table.clearFilters}
        timeZone={timeZone}
        toolbar={
          <AccountsToolbar
            searchDraft={table.draft}
            onSearchChange={table.setDraft}
            filter={undefined}
            onFilterChange={table.onFilterChange}
            tags={tagsQuery.data ?? []}
            tag={table.tag}
            onTagChange={table.onTagChange}
            showQuickFilters={false}
          />
        }
      />
      {emergencyTarget === null ? null : (
        <EmergencyAccessDialog
          account={emergencyTarget}
          onClose={() => {
            setEmergencyTarget(null);
          }}
          onDone={(message) => {
            setEmergencyTarget(null);
            onEmergencyAccessGranted?.(message);
          }}
        />
      )}
    </div>
  );
}
