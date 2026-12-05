import { useMemo, useState } from "react";
import { Line } from "react-chartjs-2";
import { buildProjectionRows, projectionAtClose, scopeDashboardJurisdictions } from "@/lib/gasto/desagregadoVm";
import { format1M } from "@/lib/gasto/logic";
import { MONTHS } from "./GastoEvolucion";
import GastoMultiSelect from "./GastoMultiSelect";
import type { DesagregadoResponse } from "./GastosDesagregadosDashboard";

type ProjectionRow = ReturnType<typeof buildProjectionRows>[number];
const money = (value: number | null) => value === null ? "Sin registros" : format1M(value);

const availableBudget = (row: ProjectionRow) =>
  row.creditMonth === row.referenceMonth && row.credit !== null && row.executed !== null
    ? row.credit - row.executed
    : null;

const requiredBudget = (row: ProjectionRow, projected: number | null) =>
  row.creditMonth === row.referenceMonth && row.credit !== null && projected !== null
    ? Math.max(0, projected - row.credit)
    : null;

function nonNegative(input: string) {
  const value = input.trim() ? Number(input.replace(",", ".")) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function PayrollProjection({ row, anio, basis }: { row: ProjectionRow; anio: number; basis: string }) {
  const [raise, setRaise] = useState("0");
  const [bonusAmount, setBonusAmount] = useState("");
  const [installments, setInstallments] = useState<number | null>(null);
  const remainingInstallments = installments ?? [6, 12].filter((mes) => mes > row.referenceMonth).length;
  const bonus = nonNegative(bonusAmount);
  const increase = nonNegative(raise);
  const nextMonth = row.referenceAmount !== null && increase !== null
    ? row.referenceAmount * (1 + increase / 100)
    : null;
  const pendingBonus = remainingInstallments > 0 && bonus === null;
  const close = projectionAtClose(row.executed, nextMonth, row.monthsRemaining, (bonus ?? 0) * remainingInstallments * 1e6);

  return (
    <div className="gasto-payroll">
      <h3 className="gasto-projection-subtitle">Personal · Total consolidado</h3>
      <p className="gasto-personal-reference">
        <strong>Mes anterior: {money(row.referenceAmount)}</strong>
        <span>Último mes del corte: {MONTHS[row.referenceMonth - 1]} {anio}.</span>
        <span>Base de la nómina: {basis === "Pagado" ? "pago efectivo" : basis}.</span>
      </p>
      {row.monthsRemaining > 0 && (
        <div className="analysis-controls">
          <label>
            Aumento para los meses restantes (%)
            <input type="text" inputMode="decimal" value={raise} onChange={(event) => setRaise(event.target.value)} />
          </label>
          <label>
            Cuotas de aguinaldo pendientes
            <select value={remainingInstallments} onChange={(event) => setInstallments(Number(event.target.value))}>
              <option value={0}>0</option>
              <option value={1}>1</option>
              <option value={2}>2</option>
            </select>
          </label>
          {remainingInstallments > 0 && (
            <label>
              Importe estimado por cuota (M$)
              <input type="text" inputMode="decimal" value={bonusAmount} onChange={(event) => setBonusAmount(event.target.value)} />
            </label>
          )}
        </div>
      )}
      <dl className="gasto-payroll-metrics">
        <div><dt>Total del corte</dt><dd>{money(row.cutAmount)}</dd></div>
        <div><dt>Ejecutado desde enero</dt><dd>{money(row.executed)}</dd></div>
        <div><dt>Crédito vigente{row.creditMonth ? ` · ${MONTHS[row.creditMonth - 1]}` : ""}</dt><dd>{money(row.credit)}</dd></div>
        <div><dt>Saldo de crédito</dt><dd>{money(availableBudget(row))}</dd></div>
        <div><dt>{pendingBonus ? "Cierre base sin aguinaldo pendiente" : "Proyección al cierre"}</dt><dd>{money(close)}</dd></div>
        <div><dt>Refuerzo estimado</dt><dd>{pendingBonus ? "Falta importe de aguinaldo" : money(requiredBudget(row, close))}</dd></div>
      </dl>
      <p className="desagregado-scope-note">
        {basis === "Ordenado" && "El pago efectivo requiere registros de la nómina en estado Pagado. "}
        Cierre estimado sobre el acumulado desde enero y la última nómina aplicada a {row.monthsRemaining} {row.monthsRemaining === 1 ? "mes restante" : "meses restantes"}.
        Las cuotas se sugieren según los cierres de junio y diciembre.
      </p>
    </div>
  );
}

function OtherExpenses({ rows }: { rows: ProjectionRow[] }) {
  const columns = [
    { label: "Rubro", value: (row: ProjectionRow) => row.rubro },
    { label: "Ejecutado desde enero", value: (row: ProjectionRow) => money(row.executed) },
    { label: "Promedio mensual", value: (row: ProjectionRow) => money(row.average) },
    { label: "Promedio 3 más altos", value: (row: ProjectionRow) => (
      <>{money(row.topAverage)}{row.topCount > 0 && row.topCount < 3 && <small>{row.topCount} {row.topCount === 1 ? "mes" : "meses"}</small>}</>
    ) },
    { label: "Punto máximo", value: (row: ProjectionRow) => (
      <>{money(row.maximum)}{row.maximumMonth && <small>{MONTHS[row.maximumMonth - 1]}</small>}</>
    ) },
    { label: "Crédito vigente", value: (row: ProjectionRow) => (
      <>{money(row.credit)}{row.credit !== null && row.creditMonth && <small>{MONTHS[row.creditMonth - 1]}</small>}</>
    ) },
    { label: "Saldo de crédito", value: (row: ProjectionRow) => money(availableBudget(row)) },
    { label: "Proyección al cierre", value: (row: ProjectionRow) => money(projectionAtClose(row.executed, row.topAverage, row.monthsRemaining)) },
    { label: "Refuerzo estimado", value: (row: ProjectionRow) => money(requiredBudget(row, projectionAtClose(row.executed, row.topAverage, row.monthsRemaining))) },
  ];
  const groups = new Map<string, ProjectionRow[]>();
  for (const row of rows) {
    const group = groups.get(row.jurisdiction) ?? [];
    group.push(row);
    groups.set(row.jurisdiction, group);
  }

  return (
    <>
      <h3 className="gasto-projection-subtitle">Resto del gasto · promedios y máximos</h3>
      <div className="desagregado-table-scroll desagregado-detail-scroll gasto-desktop-table">
        <table className="data-table gasto-fit-table gasto-projection-table">
          <thead><tr>{columns.map(({ label }) => <th key={label}>{label}</th>)}</tr></thead>
          {[...groups].map(([jurisdiction, group]) => (
            <tbody key={jurisdiction}>
              <tr className="gasto-projection-jurisdiction"><th scope="rowgroup" colSpan={columns.length}>{jurisdiction}</th></tr>
              {group.map((row) => (
                <tr key={row.id}>
                  {columns.map(({ label, value }, index) => (
                    <td key={label} className={index > 0 ? "numeric" : undefined}>{value(row)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="gasto-mobile-cards">
        {rows.map((row) => (
          <article className="gasto-mobile-card" key={row.id}>
            <h3>{row.jurisdiction} · {row.rubro}</h3>
            <dl>{columns.slice(1).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value(row)}</dd></div>)}</dl>
          </article>
        ))}
      </div>
    </>
  );
}

export default function GastoProyeccion({ data }: { data: DesagregadoResponse }) {
  const [jurisdiction, setJurisdiction] = useState("");
  const [order, setOrder] = useState<"rubro" | "credit" | "spending">("rubro");
  const [jurisdictionOrder, setJurisdictionOrder] = useState<"name" | "credit" | "spending">("name");
  const [preferredPayroll, setPreferredPayroll] = useState<"Ordenado" | "Pagado" | null>(null);
  const [selected, setSelected] = useState("");
  const [goal, setGoal] = useState("");
  const jurisdictions = useMemo(() => {
    const options = new Map(data.jurisdicciones.map((row) => [row.codigo, row.nombre]));
    for (const row of [...(data.ejecucion_hasta_corte ?? []), ...(data.creditos_vigentes ?? []), ...(data.personal_ejecucion ?? [])]) {
      options.set(row.codigo, row.nombre ?? options.get(row.codigo) ?? `Jurisdicción ${row.codigo}`);
    }
    return [...options].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }, [data]);
  const activeJurisdiction = jurisdictions.some(({ codigo }) => String(codigo) === jurisdiction) ? jurisdiction : "";
  const scoped = useMemo(() => activeJurisdiction ? scopeDashboardJurisdictions(data, [Number(activeJurisdiction)]) : data, [data, activeJurisdiction]);
  const paidAvailable = scoped.personal_ejecucion?.some(({ estado }) => estado === "Pagado");
  const orderedAvailable = scoped.personal_ejecucion?.some(({ estado }) => estado === "Ordenado");
  const payrollBasis = paidAvailable && !(orderedAvailable && preferredPayroll === "Ordenado") ? "Pagado" : "Ordenado";
  const rows = useMemo(() => buildProjectionRows(scoped, payrollBasis), [scoped, payrollBasis]);
  if (data.meta.is_snapshot) return null;

  const { anio, mesDesde, mesHasta } = data.meta.selected ?? data.meta.requested;
  const selectedState = data.meta.selected.estados?.[0] ?? "Comprometido";
  const displayedPayrollBasis = scoped.personal_ejecucion === undefined ? selectedState : payrollBasis;
  const payroll = rows.find((row) => row.personal);
  const otherRows = rows.filter((row) => !row.personal);
  const valuesByJurisdiction = new Map<string, number>();
  if (jurisdictionOrder === "credit") {
    for (const row of scoped.modificaciones_presupuestarias) {
      if (row.mes === mesHasta && row.vigente !== null) valuesByJurisdiction.set(row.nombre, row.vigente);
    }
  } else if (jurisdictionOrder === "spending") {
    for (const row of scoped.jurisdicciones) valuesByJurisdiction.set(row.nombre, row.total);
  }
  otherRows.sort((a, b) => {
    if (a.jurisdiction !== b.jurisdiction) {
      return (valuesByJurisdiction.get(b.jurisdiction) ?? -Infinity) - (valuesByJurisdiction.get(a.jurisdiction) ?? -Infinity)
        || a.jurisdiction.localeCompare(b.jurisdiction, "es");
    }
    if (order === "credit") return (b.credit ?? -Infinity) - (a.credit ?? -Infinity);
    if (order === "spending") return b.total - a.total;
    return a.rubro.localeCompare(b.rubro, "es");
  });
  const current = rows.find((row) => row.id === selected) ?? rows[0];
  const goalMillions = nonNegative(goal);
  const reference = current?.personal ? current.referenceAmount : current?.average;
  const creditByMonth = new Map<number, number>();
  for (const row of scoped.creditos_vigentes ?? []) {
    creditByMonth.set(row.mes, (creditByMonth.get(row.mes) ?? 0) + row.total);
  }
  const creditMonths = Array.from({ length: mesHasta - mesDesde + 1 }, (_, index) => mesDesde + index);

  return (
    <section className="chart-container">
      <h2 className="section-title">Promedio mensual y proyección simple</h2>
      <p className="desagregado-scope-note">Estado del corte: {selectedState}.</p>
      <div className="analysis-controls">
        {jurisdictions.length > 1 && (
          <GastoMultiSelect
            label="Jurisdicción de la proyección"
            options={jurisdictions}
            selected={activeJurisdiction ? [Number(activeJurisdiction)] : []}
            onChange={([code]) => setJurisdiction(code === undefined ? "" : String(code))}
            allLabel="Todas las jurisdicciones seleccionadas"
            jurisdiction
            single
          />
        )}
        {!activeJurisdiction && jurisdictions.length > 1 && otherRows.length > 0 && (
          <label>
            Orden de las jurisdicciones
            <select value={jurisdictionOrder} onChange={(event) => setJurisdictionOrder(event.target.value as typeof jurisdictionOrder)}>
              <option value="name">Nombre</option>
              <option value="credit">Crédito vigente al corte</option>
              <option value="spending">Gasto del corte</option>
            </select>
          </label>
        )}
        {otherRows.length > 0 && (
          <label>
            Orden dentro de cada jurisdicción
            <select value={order} onChange={(event) => setOrder(event.target.value as typeof order)}>
              <option value="rubro">Rubro</option>
              <option value="credit">Crédito vigente</option>
              <option value="spending">Total del corte</option>
            </select>
          </label>
        )}
        {paidAvailable && orderedAvailable && (
          <label>
            Base de Personal
            <select value={payrollBasis} onChange={(event) => setPreferredPayroll(event.target.value as "Ordenado" | "Pagado")}>
              <option value="Pagado">Pago efectivo</option>
              <option value="Ordenado">Ordenado</option>
            </select>
          </label>
        )}
      </div>
      {payroll && <PayrollProjection row={payroll} anio={anio} basis={displayedPayrollBasis} key={`${anio}-${payroll.referenceMonth}-${displayedPayrollBasis}`} />}
      {otherRows.length > 0 && (
        <>
          <p className="source-text">
            El promedio mensual usa los {data.meta.requested_months} meses del corte. La proyección suma el ejecutado desde enero y el promedio de hasta tres meses altos por cada mes restante.
            El saldo y el refuerzo comparan ejecución y crédito del mismo mes.
          </p>
          <OtherExpenses rows={otherRows} />
        </>
      )}
      {data.meta.missing_months.length > 0 && (
        <p className="desagregado-warning-box">Meses del corte sin registros de ejecución {data.meta.missing_months.map((mes) => MONTHS[mes - 1]).join(", ")}.</p>
      )}
      {current && (
        <details className="analysis-block">
          <summary>Comparar con una meta mensual</summary>
          <div className="analysis-controls">
            <label>
              Gasto para comparar
              <select value={current.id} onChange={(event) => { setSelected(event.target.value); setGoal(""); }}>
                {rows.map((row) => <option key={row.id} value={row.id}>{row.jurisdiction} · {row.rubro}</option>)}
              </select>
            </label>
            <label>
              Meta mensual (M$)
              <input type="text" inputMode="decimal" value={goal} onChange={(event) => setGoal(event.target.value)} />
            </label>
          </div>
          {goalMillions !== null && reference != null && (
            <p className="source-text">Diferencia frente a la meta {format1M(reference - goalMillions * 1e6)}.</p>
          )}
        </details>
      )}
      {creditByMonth.size > 0 && (
        <details className="analysis-block">
          <summary>Ver crédito vigente por mes</summary>
          <div className="gasto-executive-chart" role="img" aria-label="Evolución mensual del crédito vigente">
            <Line
              data={{
                labels: creditMonths.map((month) => MONTHS[month - 1]),
                datasets: [{ label: "Crédito vigente (M$)", data: creditMonths.map((month) => creditByMonth.has(month) ? creditByMonth.get(month)! / 1e6 : null), borderColor: "#0f766e", tension: 0, pointRadius: 3 }],
              }}
              options={{ responsive: true, maintainAspectRatio: false, locale: "es-AR", plugins: { legend: { position: "bottom" } } }}
            />
          </div>
        </details>
      )}
      {!rows.length && <p>Sin registros de ejecución en este corte.</p>}
    </section>
  );
}
