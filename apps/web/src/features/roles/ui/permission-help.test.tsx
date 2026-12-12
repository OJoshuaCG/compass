import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { PermissionAreas } from './permission-areas';
import { PermissionCatalog } from './permission-catalog';
import { PermissionPicker } from './permission-picker';

const noop = () => undefined;

const groupsWithHelp = [
  {
    id: 'user',
    label: 'Usuarios',
    options: [
      { id: 'user.invite', label: 'Invitar', help: 'Invita a personas nuevas.' },
      { id: 'user.update', label: 'Actualizar' },
    ],
  },
];

describe('PermissionAreas', () => {
  it('describes the checkbox with its help without changing its accessible name', () => {
    render(
      <PermissionAreas
        groups={groupsWithHelp}
        selected={[]}
        onChange={noop}
        emptyMessage="vacío"
        selectAllLabel={(area) => `todos ${area}`}
        clearAllLabel={(area) => `quitar ${area}`}
        selectAllText="Todos"
        clearAllText="Quitar"
      />,
    );
    const withHelp = screen.getByRole('checkbox', { name: 'Invitar' });
    expect(withHelp).toHaveAccessibleDescription('Invita a personas nuevas.');
    const withoutHelp = screen.getByRole('checkbox', { name: 'Actualizar' });
    expect(withoutHelp).not.toHaveAttribute('aria-describedby');
  });
});

describe('PermissionPicker', () => {
  it('adds the option help to the checkbox description and keeps it optional', () => {
    render(
      <PermissionPicker
        legend="Permisos"
        help="Ayuda general"
        groups={groupsWithHelp}
        emptyMessage="vacío"
        selected={[]}
        onChange={noop}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'Invitar' })).toHaveAccessibleDescription(
      'Invita a personas nuevas.',
    );
    expect(screen.getByRole('checkbox', { name: 'Actualizar' })).not.toHaveAttribute(
      'aria-describedby',
    );
  });
});

describe('PermissionCatalog', () => {
  it('shows the help under the label and works without it', () => {
    render(
      <PermissionCatalog
        emptyMessage="vacío"
        groups={[
          {
            id: 'user',
            label: 'Usuarios',
            items: [
              {
                id: 'a',
                label: 'Invitar',
                help: 'Invita a personas nuevas.',
                maxRankLabel: 'Hasta 2',
              },
              { id: 'b', label: 'Actualizar', maxRankLabel: 'Hasta 3' },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText('Invita a personas nuevas.')).toBeVisible();
    expect(screen.getByText('Actualizar')).toBeVisible();
  });
});
