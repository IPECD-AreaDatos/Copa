import { useId, useRef, useState } from "react";
import { matchesJurisdiction, normalizeSearch } from "@/lib/gasto/desagregadoVm";

type Option = { codigo: number; nombre: string };
export default function GastoMultiSelect({
  label,
  options,
  selected,
  onChange,
  allLabel,
  searchLabel,
  jurisdiction = false,
  single = false,
}: {
  label: string;
  options: Option[];
  selected: number[];
  onChange: (values: number[]) => void;
  allLabel?: string;
  searchLabel?: string;
  jurisdiction?: boolean;
  single?: boolean;
}) {
  const id = useId();
  const dropdown = useRef<HTMLDetailsElement>(null);
  const [search, setSearch] = useState("");
  const words = normalizeSearch(search.trim()).split(/\s+/).filter(Boolean);
  const visible = options.filter((option) => jurisdiction
    ? matchesJurisdiction(option, search)
    : words.every((word) => normalizeSearch(`${option.codigo} ${option.nombre}`).includes(word)),
  );
  const description = single && selected.length
    ? options.find(({ codigo }) => codigo === selected[0])?.nombre ?? selected.join(" + ")
    : selected.length ? selected.join(" + ") : allLabel ?? "Seleccionar";

  function choose(values: number[]) {
    onChange(values);
    if (!single || !dropdown.current) return;
    dropdown.current.open = false;
    dropdown.current.querySelector("summary")?.focus();
    setSearch("");
  }
  return (
    <div className="sf-group desagregado-chapter-filter">
      <span className="desagregado-filter-label" id={id}>
        {label}
      </span>
      <details
        className="gasto-multi-dropdown"
        ref={dropdown}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
      >
        <summary
          className="gasto-multi-trigger"
          aria-label={`${label}: ${description}`}
          title={description}
        >
          <span>{description}</span>
          <span aria-hidden="true">⌄</span>
        </summary>
        <div className="gasto-multi-menu" role="group" aria-labelledby={id}>
          {(searchLabel || jurisdiction) && (
            <input
              className="gasto-multi-search"
              type="search"
              aria-label={searchLabel ?? `Buscar en ${label.toLowerCase()}`}
              placeholder={searchLabel ?? "Nombre, código o sigla"}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
          {allLabel && <button
            type="button"
            className="desagregado-chapter-preset"
            aria-pressed={!selected.length}
            onClick={() => choose([])}
          >
            {allLabel}
          </button>}
          {visible.map((option) => (
            <label key={option.codigo} className="gasto-multi-option" title={option.nombre}>
              <input
                type={single ? "radio" : "checkbox"}
                name={single ? id : undefined}
                checked={selected.includes(option.codigo)}
                onChange={(event) =>
                  choose(
                    single ? [option.codigo] : event.target.checked
                      ? [...selected, option.codigo].sort((a, b) => a - b)
                      : selected.filter((code) => code !== option.codigo),
                  )
                }
              />
              <span>
                {option.codigo} · {option.nombre}
              </span>
            </label>
          ))}
          {search && !visible.length && <p className="desagregado-chapter-help">Sin coincidencias</p>}
        </div>
      </details>
    </div>
  );
}
