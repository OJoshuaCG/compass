import { Avatar } from '@iam/ui';

export type PersonCellProps = {
  displayName: string;
  /** Segunda línea opcional (el correo en la gestión del equipo). */
  email?: string;
};

/**
 * Celda de persona del directorio: avatar con iniciales y nombre, y el correo debajo cuando se da.
 * El avatar es decorativo (`aria-hidden`), así que el nombre accesible sigue siendo solo el nombre
 * (y el correo si lo hay).
 */
export function PersonCell({ displayName, email }: PersonCellProps) {
  return (
    <span className="flex items-center gap-3">
      <Avatar name={displayName} />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium text-text">{displayName}</span>
        {email !== undefined ? <span className="text-text-muted">{email}</span> : null}
      </span>
    </span>
  );
}
