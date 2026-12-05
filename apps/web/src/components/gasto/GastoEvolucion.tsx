import { useMemo, useState } from "react";
import { Line } from "react-chartjs-2";
import { Chart as ChartJS, CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend } from "chart.js";
import {
  buildGroupedRubros,
  monthlyRubroValues,
} from "@/lib/gasto/desagregadoVm";
import { format1M } from "@/lib/gasto/logic";
import type { DesagregadoResponse } from "./GastosDesagregadosDashboard";

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend);

const RUBRO_COLORS: Record<string, string> = {
  personal: "#075985",
  bienes_servicios: "#0f766e",
  transferencias: "#b91c1c",
  coparticipacion: "#7c3aed",
  bienes_uso: "#b45309",
  otros: "#475569",
};

export const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];
export function GastoEvolucion({ data }: { data: DesagregadoResponse }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const [rubro, setRubro] = useState("");
  const rubros = useMemo(() => buildGroupedRubros(data), [data]);
  const values = useMemo(() => monthlyRubroValues(data), [data]);
  const { mesDesde, mesHasta } = data.meta.selected;
  const months = Array.from({ length: mesHasta - mesDesde + 1 }, (_, index) => mesDesde + index);
  const loaded = new Set(data.monthly_rubros.map((row) => row.mes));
  const hasChart = !data.meta.is_snapshot && loaded.size > 1;
  const selectedRubro = rubros.find(({ codigo }) => codigo === rubro);
  const plotted = selectedRubro ? [selectedRubro] : rubros;
  return (
    <section className="chart-container">
      <h2 className="section-title">Evolución mensual por rubro</h2>
      <p className="section-subtitle">
        Montos en millones de pesos. Otros reúne activos financieros, otros
        gastos, seguridad social, deuda y gastos figurativos.
      </p>
      {hasChart && <div className="desagregado-tabs" aria-label="Vista de evolución por rubro">
        <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>Gráfico</button>
        <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Tabla mensual</button>
      </div>}
      {hasChart && view === "chart" ? (
        <>
          <div className="analysis-controls">
            <label>
              Rubro del gráfico
              <select value={selectedRubro?.codigo ?? ""} onChange={(event) => setRubro(event.target.value)}>
                <option value="">Todos los rubros</option>
                {rubros.map(({ codigo, nombre }) => <option key={codigo} value={codigo}>{nombre}</option>)}
              </select>
            </label>
          </div>
          <div className="gasto-executive-chart" role="img" aria-label="Líneas de gasto mensual por rubro">
            <Line
              data={{
                labels: months.map((mes) => MONTHS[mes - 1].slice(0, 3)),
                datasets: plotted.map((item) => ({
                  label: item.nombre,
                  data: months.map((mes) => loaded.has(mes) ? (values.get(`${mes}|${item.codigo}`) ?? 0) / 1e6 : null),
                  borderColor: RUBRO_COLORS[item.codigo],
                  backgroundColor: RUBRO_COLORS[item.codigo],
                  tension: 0,
                  pointRadius: 3,
                })),
              }}
              options={{
                responsive: true,
                animation: false,
                maintainAspectRatio: false,
                locale: "es-AR",
                interaction: { mode: "index", intersect: false },
                scales: { y: { title: { display: true, text: "Millones de pesos" } } },
                plugins: { legend: { position: "bottom", labels: { usePointStyle: true } } },
              }}
            />
          </div>
        </>
      ) : <>
      <div className="desagregado-table-scroll gasto-desktop-table">
        <table className="data-table gasto-fit-table gasto-month-table">
          <thead>
            <tr>
              <th>Mes</th>
              {rubros.map((r) => (
                <th className="numeric" key={r.codigo}>
                  {r.nombre}
                </th>
              ))}
              <th className="numeric">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.monthly.map((m) => (
              <tr key={m.mes}>
                <th scope="row">{MONTHS[m.mes - 1]}</th>
                {rubros.map((r) => (
                  <td className="numeric" key={r.codigo}>
                    {format1M(values.get(`${m.mes}|${r.codigo}`) ?? 0)}
                  </td>
                ))}
                <td className="numeric">
                  <strong>{format1M(m.total)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Total del corte</th>
              {rubros.map((r) => (
                <td className="numeric" key={r.codigo}>
                  {format1M(r.total)}
                </td>
              ))}
              <td className="numeric">{format1M(data.total)}</td>
            </tr>
          </tfoot>
        </table>
        {!data.monthly.length && (
          <p>No hay registros mensuales para este corte.</p>
        )}
      </div>
      <div className="gasto-mobile-cards">
        {data.monthly.map((month) => (
          <article className="gasto-mobile-card" key={month.mes}>
            <h3>{MONTHS[month.mes - 1]}</h3>
            <dl>
              {rubros.map((r) => (
                <div key={r.codigo}>
                  <dt>{r.nombre}</dt>
                  <dd>
                    {format1M(values.get(`${month.mes}|${r.codigo}`) ?? 0)}
                  </dd>
                </div>
              ))}
              <div className="gasto-mobile-total">
                <dt>Total</dt>
                <dd>{format1M(month.total)}</dd>
              </div>
            </dl>
          </article>
        ))}
      </div>
      </>}
    </section>
  );
}
