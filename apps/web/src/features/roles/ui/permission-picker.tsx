import { Alert, Checkbox } from '@iam/ui';
import { useId } from 'react';

export type PermissionOption = {
  id: string;
  /** Ya traducido. */
  label: string;
  /** Ya traducido: una línea de ayuda bajo la etiqueta, enlazada a la casilla con `aria-describedby`. */
  help?: string | undefined;
};
export type PermissionPickerGroup = {
  id: string;
  /** Ya traducido. */
  label: string;
  options: PermissionOption[];
};

export type PermissionPickerProps = {
  legend: string;
  help: string;
  groups: PermissionPickerGroup[];
  /** Texto que se muestra si no hay nada que elegir. */
  emptyMessage: string;
  selected: readonly string[];
  onChange: (selected: string[]) => void;
  /** Mensaje de error ya traducido; marca el grupo como inválido. */
  error?: string | undefined;
  /** Marca la leyenda con asterisco. Por defecto sí; los permisos especiales son opcionales. */
  required?: boolean;
  /** Segunda línea de ayuda fija, ya traducida; se enlaza al grupo junto con `help`. */
  extraHelp?: string | undefined;
  /** Aviso informativo ya traducido que se muestra sobre las casillas. */
  notice?: string | undefined;
  /** Texto ya traducido de "cambios sin guardar"; solo se pasa cuando el bloque difiere de lo guardado. */
  unsavedLabel?: string | undefined;
};

/**
 * Casillas de permisos agrupadas por área. Presentacional: recibe todo traducido. Cada área es un
 * `fieldset` con leyenda dentro del `fieldset` general; el error se anuncia con `role="alert"`.
 */
export function PermissionPicker({
  legend,
  help,
  groups,
  emptyMessage,
  selected,
  onChange,
  error,
  required = true,
  extraHelp,
  notice,
  unsavedLabel,
}: PermissionPickerProps) {
  const base = useId();
  const helpId = `${base}-help`;
  const extraHelpId = `${base}-extra-help`;
  const errorId = `${base}-error`;
  const helpIds = extraHelp !== undefined ? `${helpId} ${extraHelpId}` : helpId;
  const describedBy = error !== undefined ? `${errorId} ${helpIds}` : helpIds;

  function toggle(id: string, checked: boolean) {
    onChange(checked ? [...selected, id] : selected.filter((value) => value !== id));
  }

  return (
    <fieldset aria-describedby={describedBy} className="flex flex-col gap-3">
      <legend className="text-sm font-medium text-text">
        {legend}
        {required ? (
          <span aria-hidden="true" className="ms-1 text-danger">
            *
          </span>
        ) : null}
      </legend>
      {unsavedLabel !== undefined ? (
        <p role="status" className="text-sm font-medium text-warning">
          {unsavedLabel}
        </p>
      ) : null}
      <p id={helpId} className="text-sm text-text-secondary">
        {help}
      </p>
      {extraHelp !== undefined ? (
        <p id={extraHelpId} className="text-sm text-text-secondary">
          {extraHelp}
        </p>
      ) : null}
      {notice !== undefined ? <Alert tone="info">{notice}</Alert> : null}
      {groups.length === 0 ? <p className="text-sm text-text-secondary">{emptyMessage}</p> : null}
      <div className="flex max-h-72 flex-col gap-3 overflow-y-auto">
        {groups.map((group) => (
          <fieldset key={group.id} className="flex flex-col gap-1">
            <legend className="text-xs font-medium uppercase text-text-muted">{group.label}</legend>
            {group.options.map((option) => (
              <div key={option.id} className="flex flex-col">
                <label className="flex min-h-6 items-center gap-2 text-sm text-text">
                  <Checkbox
                    value={option.id}
                    checked={selected.includes(option.id)}
                    aria-describedby={
                      option.help !== undefined ? `${base}-${option.id}-help` : undefined
                    }
                    onChange={(event) => {
                      toggle(option.id, event.target.checked);
                    }}
                  />
                  {option.label}
                </label>
                {option.help !== undefined ? (
                  // Fuera de la etiqueta: si no, el nombre accesible de la casilla incluiría la ayuda.
                  // `ps-8` alinea con el texto de la etiqueta (casilla de 24 px más el hueco de 8 px).
                  <p id={`${base}-${option.id}-help`} className="ps-8 text-xs text-text-secondary">
                    {option.help}
                  </p>
                ) : null}
              </div>
            ))}
          </fieldset>
        ))}
      </div>
      {error !== undefined ? (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
