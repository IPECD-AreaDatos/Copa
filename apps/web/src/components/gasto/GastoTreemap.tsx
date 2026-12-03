import { useState } from "react";
import { format1M, formatPctOneDecimal } from "@/lib/gasto/logic";
import type { DesagregadoResponse } from "./GastosDesagregadosDashboard";

type Rubro = { id: string; label: string; total: number; share: number | null };
type Area = { left: number; top: number; width: number; height: number };
type Tile = Area & { rubro: Rubro };

function tilePositions(rubros: Rubro[], area: Area): Tile[] {
  if (rubros.length === 1) return [{ ...area, rubro: rubros[0] }];
  if (!rubros.length) return [];

  const total = rubros.reduce((sum, rubro) => sum + rubro.total, 0);
  let firstTotal = rubros[0].total;
  let split = 1;
  while (split < rubros.length - 1 && firstTotal + rubros[split].total / 2 < total / 2) {
    firstTotal += rubros[split].total;
    split += 1;
  }
  const fraction = firstTotal / total;
  const first = { ...area };
  const second = { ...area };
  if (area.width >= area.height) {
    first.width *= fraction;
    second.left += first.width;
    second.width -= first.width;
  } else {
    first.height *= fraction;
    second.top += first.height;
    second.height -= first.height;
  }
  return [...tilePositions(rubros.slice(0, split), first), ...tilePositions(rubros.slice(split), second)];
}

export default function GastoTreemap({ rubros, data }: { rubros: Rubro[]; data: DesagregadoResponse }) {
  const [selected, setSelected] = useState("");
  const tiles = tilePositions(rubros.filter((row) => row.total > 0).sort((a, b) => b.total - a.total), {
    left: 0, top: 0, width: 100, height: 100,
  });
  if (!tiles.length) return null;

  const last = data.meta.selected.mesHasta;
  const months = new Set(data.monthly_rubros.map((row) => row.mes));
  const variation = (code: string) => {
    if (data.meta.is_snapshot || !months.has(last) || !months.has(last - 1)) return null;
    const total = (month: number) => data.monthly_rubros
      .filter((row) => row.mes === month && (row.rubro.codigo === "seguridad_social" ? "transferencias" : row.rubro.codigo) === code)
      .reduce((sum, row) => sum + row.total, 0);
    const prior = total(last - 1);
    return prior > 0 ? (total(last) / prior - 1) * 100 : null;
  };
  const variationText = (rate: number | null) => rate === null ? "Sin comparación mensual" : `${rate > 0 ? "+" : ""}${formatPctOneDecimal(rate)} mensual`;
  const detail = tiles.find(({ rubro }) => rubro.id === selected)?.rubro ?? tiles[0].rubro;
  return (
    <div className="gasto-treemap">
      <div className="gasto-treemap-area" role="group" aria-label="Participación de cada rubro en el gasto">
        {tiles.map(({ rubro, left, top, width, height }) => {
          const rate = variation(rubro.id);
          return (
            <button
              type="button"
              key={rubro.id}
              className="gasto-treemap-tile"
              data-variation={rate === null || rate === 0 ? "neutral" : rate > 0 ? "up" : "down"}
              style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
              aria-pressed={detail.id === rubro.id}
              aria-label={`${rubro.label}, ${format1M(rubro.total)}, ${variationText(rate)}`}
              onClick={() => setSelected(rubro.id)}
            >
              {width >= 24 && height >= 20 && <span>{rubro.label}</span>}
            </button>
          );
        })}
      </div>
      <div className="gasto-treemap-detail" aria-live="polite">
        <strong>{detail.label}</strong>
        <span>{format1M(detail.total)}{detail.share === null ? "" : ` · ${formatPctOneDecimal(detail.share)} del total`} · {variationText(variation(detail.id))}</span>
      </div>
      <p className="desagregado-scope-note">Área por monto. Rojo si sube y verde si baja frente al mes anterior.</p>
    </div>
  );
}
