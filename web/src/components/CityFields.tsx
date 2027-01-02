import { useId, useState } from 'react';
import { useApi } from '../lib/useApi';
import { Alert, inputClass } from './ui';

interface Option {
  id: string;
  name: string;
}

/** Departamento y ciudad donde vive el jugador (catálogo de municipios de Colombia). */
export function CityFields({
  city,
  onChange,
  hint,
}: {
  city?: { id: string; department: { id: string } } | null;
  /** '' mientras no haya ciudad elegida. */
  onChange: (cityId: string) => void;
  hint?: string;
}) {
  const id = useId();
  const [departmentId, setDepartmentId] = useState(city?.department.id ?? '');
  const [cityId, setCityId] = useState(city?.id ?? '');
  const departments = useApi<Option[]>('/catalogs/departments');
  const cities = useApi<Option[]>(departmentId ? `/catalogs/departments/${departmentId}/cities` : null);
  const error = departments.error ?? cities.error;

  function choose(next: string) {
    setCityId(next);
    onChange(next);
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-department`} className="text-sm font-medium">
          Departamento
        </label>
        <select
          id={`${id}-department`}
          className={inputClass}
          required
          value={departmentId}
          onChange={(e) => {
            setDepartmentId(e.target.value);
            choose('');
          }}
        >
          <option value="">Elige tu departamento</option>
          {departments.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-city`} className="text-sm font-medium">
          Ciudad
        </label>
        <select
          id={`${id}-city`}
          className={inputClass}
          required
          disabled={!departmentId || cities.loading}
          value={cityId}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{cities.loading ? 'Cargando…' : 'Elige tu ciudad'}</option>
          {departmentId &&
            cities.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        {hint && <p className="text-xs text-fg-3">{hint}</p>}
      </div>
    </div>
  );
}
