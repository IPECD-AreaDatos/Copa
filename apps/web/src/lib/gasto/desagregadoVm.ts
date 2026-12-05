import type { DesagregadoResponse } from "@/components/gasto/GastosDesagregadosDashboard";

export const GROUPED_RUBRO_LABELS: Record<string, string> = {
  personal: "Personal",
  bienes_servicios: "Bienes y servicios",
  transferencias: "Transferencias",
  coparticipacion: "Coparticipación",
  bienes_uso: "Bienes de uso",
  otros: "Otros",
};
export const groupedRubro = (code: string) =>
  ["seguridad_social", "deuda", "figurativos"].includes(code) ? "otros" : code;
export const normalizeSearch = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const JURISDICTION_CONNECTORS = new Set(["de", "del", "la", "las", "el", "los", "y"]);

export function matchesJurisdiction(option: { codigo: number; nombre: string }, query: string) {
  const tokenize = (text: string) => normalizeSearch(text).match(/[a-z0-9]+/g) ?? [];
  const terms = tokenize(query).filter((term) => !JURISDICTION_CONNECTORS.has(term));
  const words = tokenize(option.nombre).filter((term) => !JURISDICTION_CONNECTORS.has(term));
  const acronym = words.map((word) => word[0]).join("");
  return terms.every((term) => /^\d+$/.test(term)
    ? term === String(option.codigo)
    : term === acronym || words.some((word) => word.startsWith(term)));
}
type AccountRow = DesagregadoResponse["jurisdiccion_subpartidas"][number];
export type MatrixRow = {
  id: string;
  label: string;
  total: number;
  rubros: Record<string, number>;
};

export function scopeDashboardJurisdictions(
  data: DesagregadoResponse,
  codes: number[],
) {
  const jurisdictionRows = data.jurisdicciones_rubros.filter((r) =>
    codes.includes(r.codigo),
  );
  const monthlyJurisdictions = data.monthly_jurisdicciones_rubros.filter((r) =>
    codes.includes(r.codigo),
  );
  const total = jurisdictionRows.reduce((sum, r) => sum + r.total, 0);
  const rubros = data.rubros.map((r) => {
    const amount = jurisdictionRows
      .filter((j) => j.rubro.codigo === r.codigo)
      .reduce((sum, j) => sum + j.total, 0);
    return {
      ...r,
      total: amount,
      participacion: total === 0 ? 0 : (amount / total) * 100,
    };
  });
  const monthly = data.monthly.map((m) => ({
    ...m,
    total: monthlyJurisdictions
      .filter((r) => r.mes === m.mes)
      .reduce((sum, r) => sum + r.total, 0),
  }));
  const monthlyRubros = new Map<
    string,
    DesagregadoResponse["monthly_rubros"][number]
  >();
  for (const r of monthlyJurisdictions) {
    const key = `${r.mes}|${r.rubro.codigo}`;
    const value = monthlyRubros.get(key) ?? {
      mes: r.mes,
      rubro: {
        codigo: r.rubro.codigo,
        nombre:
          data.rubros.find((x) => x.codigo === r.rubro.codigo)?.nombre ??
          r.rubro.codigo,
      },
      total: 0,
      filas: 0,
    };
    value.total += r.total;
    monthlyRubros.set(key, value);
  }
  return {
    ...data,
    total,
    rubros,
    monthly,
    jurisdicciones: data.jurisdicciones.filter((r) => codes.includes(r.codigo)),
    jurisdicciones_rubros: jurisdictionRows,
    monthly_jurisdicciones_rubros: monthlyJurisdictions,
    ejecucion_hasta_corte: data.ejecucion_hasta_corte?.filter((r) => codes.includes(r.codigo)),
    creditos_vigentes: data.creditos_vigentes?.filter((r) => codes.includes(r.codigo)),
    personal_ejecucion: data.personal_ejecucion?.filter((r) => codes.includes(r.codigo)),
    modificaciones_presupuestarias: data.modificaciones_presupuestarias?.filter((r) => codes.includes(r.codigo)) ?? [],
    monthly_rubros: [...monthlyRubros.values()],
    jurisdiccion_subpartidas: data.jurisdiccion_subpartidas.filter((r) =>
      codes.includes(r.jurisdiccion.codigo),
    ),
  };
}

export function buildGroupedRubros(data: DesagregadoResponse) {
  const totals = new Map<string, number>();
  data.rubros.forEach((r) =>
    totals.set(
      groupedRubro(r.codigo),
      (totals.get(groupedRubro(r.codigo)) ?? 0) + r.total,
    ),
  );
  return Object.entries(GROUPED_RUBRO_LABELS)
    .filter(([code]) => totals.has(code))
    .map(([codigo, nombre]) => ({
      codigo,
      nombre,
      total: totals.get(codigo)!,
    }));
}

export function monthlyRubroValues(data: DesagregadoResponse) {
  const values = new Map<string, number>();
  for (const row of data.monthly_rubros) {
    const key = `${row.mes}|${groupedRubro(row.rubro.codigo)}`;
    values.set(key, (values.get(key) ?? 0) + row.total);
  }
  return values;
}

export function buildMatrixRows(data: DesagregadoResponse): MatrixRow[] {
  const rows = new Map(
    data.jurisdicciones.map((r) => [
      r.codigo,
      {
        id: String(r.codigo),
        label: r.nombre,
        total: r.total,
        rubros: {} as Record<string, number>,
      },
    ]),
  );
  for (const row of data.jurisdicciones_rubros) {
    const target = rows.get(row.codigo);
    if (!target) continue;
    const code = groupedRubro(row.rubro.codigo);
    target.rubros[code] = (target.rubros[code] ?? 0) + row.total;
  }
  return [...rows.values()];
}

export function sortMatrixRows<T extends MatrixRow>(
  rows: T[],
  key: string,
  descending: boolean,
) {
  return [...rows].sort((a, b) => {
    const comparison =
      key === "label"
        ? a.label.localeCompare(b.label, "es")
        : (key === "total" ? a.total : (a.rubros[key] ?? 0)) -
          (key === "total" ? b.total : (b.rubros[key] ?? 0));
    return (descending ? -comparison : comparison) || a.id.localeCompare(b.id);
  });
}

function amountsByJurisdictionAndRubro(rows: DesagregadoResponse["monthly_jurisdicciones_rubros"]) {
  const amounts = new Map<string, Map<number, number>>();
  const loadedByJurisdiction = new Map<number, Set<number>>();
  for (const row of rows) {
    const loaded = loadedByJurisdiction.get(row.codigo) ?? new Set<number>();
    loaded.add(row.mes);
    loadedByJurisdiction.set(row.codigo, loaded);
    const id = `${row.codigo}|${groupedRubro(row.rubro.codigo)}`;
    const months = amounts.get(id) ?? new Map<number, number>();
    months.set(row.mes, (months.get(row.mes) ?? 0) + row.total);
    amounts.set(id, months);
  }
  return { amounts, loadedByJurisdiction };
}

function completeSum(values: (number | null)[]) {
  return values.every((value) => value !== null)
    ? values.reduce<number>((total, value) => total + (value ?? 0), 0)
    : null;
}

export function buildProjectionRows(data: DesagregadoResponse, payrollBasis: "Ordenado" | "Pagado" = "Ordenado") {
  if (data.meta.is_snapshot) return [];
  const selected = data.monthly_jurisdicciones_rubros;
  const yearToDate = data.ejecucion_hasta_corte ?? selected;
  const credits = data.creditos_vigentes ?? [];
  const monthly = amountsByJurisdictionAndRubro(selected).amounts;
  const { amounts: yearAmounts, loadedByJurisdiction } = amountsByJurisdictionAndRubro(yearToDate);
  const creditAmounts = amountsByJurisdictionAndRubro(credits).amounts;
  const payroll = data.personal_ejecucion;
  const payrollAmounts = payroll === undefined
    ? null
    : amountsByJurisdictionAndRubro(payroll.filter((row) => row.estado === payrollBasis));
  const loadedMonths = new Set(data.monthly.map((r) => r.mes));
  const referenceMonth = data.meta.selected?.mesHasta
    ?? data.meta.requested?.mesHasta
    ?? Math.max(0, ...loadedMonths);
  const fiscalMonths = Array.from({ length: referenceMonth }, (_, index) => index + 1);
  const selectedMonths = fiscalMonths.filter((month) => month >= (data.meta.selected?.mesDesde ?? 1));
  const monthsRemaining = 12 - referenceMonth;
  const creditMonth = Math.max(0, ...credits.map((r) => r.mes)) || null;
  const selections = new Map<string, { jurisdiction: string; total: number }>(buildMatrixRows(data).flatMap((row) => Object.entries(row.rubros)
    .map(([rubro, total]) => [`${row.id}|${rubro}`, { jurisdiction: row.label, total }] as const)));
  const names = new Map(data.jurisdicciones.map((row) => [row.codigo, row.nombre]));
  for (const row of [...yearToDate, ...credits, ...(payroll ?? [])]) {
    const id = `${row.codigo}|${groupedRubro(row.rubro.codigo)}`;
    if (!selections.has(id)) {
      selections.set(id, { jurisdiction: row.nombre ?? names.get(row.codigo) ?? `Jurisdicción ${row.codigo}`, total: 0 });
    }
  }

  const rows = [...selections].map(([id, { jurisdiction, total }]) => {
    const [jurisdictionCode, code] = id.split("|");
    const personal = code === "personal";
    const basis = personal ? payrollAmounts : null;
    const coverage = (basis?.loadedByJurisdiction ?? loadedByJurisdiction).get(Number(jurisdictionCode));
    const amounts = (basis?.amounts ?? yearAmounts).get(id);
    const executed = coverage && fiscalMonths.every((month) => coverage.has(month))
      ? fiscalMonths.reduce((sum, month) => sum + (amounts?.get(month) ?? 0), 0)
      : null;
    const cutAmount = basis
      ? (selectedMonths.every((month) => coverage?.has(month))
        ? selectedMonths.reduce((sum, month) => sum + (amounts?.get(month) ?? 0), 0)
        : null)
      : total;
    const observed = personal ? [] : [...loadedMonths]
      .map((mes) => ({ mes, total: monthly.get(id)?.get(mes) ?? 0 }))
      .sort((a, b) => b.total - a.total || a.mes - b.mes);
    const top = observed.slice(0, 3);
    const credit = creditMonth === null ? null : creditAmounts.get(id)?.get(creditMonth) ?? null;
    return {
      id, jurisdiction, total, personal, executed, credit, creditMonth, referenceMonth, monthsRemaining,
      cutAmount,
      rubro: GROUPED_RUBRO_LABELS[code] ?? code,
      referenceAmount: coverage?.has(referenceMonth) ? amounts?.get(referenceMonth) ?? 0 : null,
      average: personal ? null : total / data.meta.requested_months,
      topAverage: top.length ? top.reduce((sum, row) => sum + row.total, 0) / top.length : null,
      topCount: top.length,
      maximum: observed[0]?.total ?? null,
      maximumMonth: observed[0]?.mes ?? null,
    };
  });

  const otherRows = rows.filter((row) => !row.personal)
    .sort((a, b) => a.jurisdiction.localeCompare(b.jurisdiction, "es") || a.rubro.localeCompare(b.rubro, "es"));
  const payrollRows = rows.filter((row) => row.personal);
  if (!payrollRows.length) return otherRows;
  return [{
    ...payrollRows[0],
    id: "personal",
    jurisdiction: "Selección completa",
    total: payrollRows.reduce((sum, row) => sum + row.total, 0),
    cutAmount: completeSum(payrollRows.map(({ cutAmount }) => cutAmount)),
    executed: completeSum(payrollRows.map(({ executed }) => executed)),
    credit: completeSum(payrollRows.map(({ credit }) => credit)),
    referenceAmount: completeSum(payrollRows.map(({ referenceAmount }) => referenceAmount)),
  }, ...otherRows];
}

export function projectionAtClose(executed: number | null, monthly: number | null, monthsRemaining: number, bonus = 0) {
  if (executed === null || (monthly === null && monthsRemaining > 0)) return null;
  return executed + (monthly ?? 0) * monthsRemaining + bonus;
}

const accountId = (row: AccountRow) =>
  [421, 423].includes(row.subpartida.codigo)
    ? "421+423"
    : String(row.subpartida.codigo);
export function buildAccountGroups(
  rows: AccountRow[],
  chapters: number[] = [],
  includeCop = true,
  jurisdictions: number[] = [],
) {
  const selected = rows.filter(
    (r) =>
      (!chapters.length || chapters.includes(r.partida.codigo)) &&
      (!jurisdictions.length || jurisdictions.includes(r.jurisdiccion.codigo)) &&
      (includeCop || ![571, 587].includes(r.subpartida.codigo)),
  );
  const personalMap = new Map<
    number,
    { id: string; label: string; total: number }
  >();
  const accounts = new Map<
    string,
    {
      id: string;
      label: string;
      chapter: number;
      total: number;
      codes: number[];
      jurisdictions: Map<number, { id: string; label: string; total: number }>;
    }
  >();
  for (const row of selected) {
    const jurisdiction = row.jurisdiccion;
    if (row.partida.codigo === 100) {
      const target = personalMap.get(jurisdiction.codigo) ?? {
        id: String(jurisdiction.codigo),
        label: jurisdiction.nombre,
        total: 0,
      };
      target.total += row.total;
      personalMap.set(jurisdiction.codigo, target);
      continue;
    }
    const id = accountId(row);
    const account = accounts.get(id) ?? {
      id,
      label:
        id === "421+423"
          ? "Construcciones y redeterminaciones en bienes de dominio privado"
          : row.subpartida.nombre,
      chapter: row.partida.codigo,
      total: 0,
      codes: [] as number[],
      jurisdictions: new Map<
        number,
        { id: string; label: string; total: number }
      >(),
    };
    account.total += row.total;
    if (!account.codes.includes(row.subpartida.codigo))
      account.codes.push(row.subpartida.codigo);
    const target = account.jurisdictions.get(jurisdiction.codigo) ?? {
      id: String(jurisdiction.codigo),
      label: jurisdiction.nombre,
      total: 0,
    };
    target.total += row.total;
    account.jurisdictions.set(jurisdiction.codigo, target);
    accounts.set(id, account);
  }
  const restTotal = [...accounts.values()].reduce((sum, r) => sum + r.total, 0);
  let accumulated = 0;
  const rankedAccounts = [...accounts.values()]
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id))
    .map((a, index) => {
      accumulated += a.total;
      return {
        ...a,
        rank: index + 1,
        share: restTotal === 0 ? null : (a.total / restTotal) * 100,
        cumulative: restTotal === 0 ? null : (accumulated / restTotal) * 100,
        jurisdictions: [...a.jurisdictions.values()].sort(
          (a, b) => b.total - a.total,
        ),
      };
    });
  const personal = [...personalMap.values()].sort((a, b) => b.total - a.total);
  return {
    accounts: rankedAccounts,
    restTotal,
    personal,
    personalTotal: personal.reduce((sum, r) => sum + r.total, 0),
  };
}

export function buildConcentration(
  data: DesagregadoResponse,
  includePersonal: boolean,
  showAll: boolean,
) {
  const totals = new Map<
    number,
    { id: number; label: string; total: number }
  >();
  for (const row of data.jurisdiccion_subpartidas) {
    if (
      ![
        200,
        300,
        400,
        500,
        600,
        800,
        ...(includePersonal ? [100] : []),
      ].includes(row.partida.codigo) ||
      [571, 587].includes(row.subpartida.codigo)
    )
      continue;
    const j = row.jurisdiccion;
    const target = totals.get(j.codigo) ?? {
      id: j.codigo,
      label: j.nombre,
      total: 0,
    };
    target.total += row.total;
    totals.set(j.codigo, target);
  }
  const ranked = [...totals.values()].sort(
    (a, b) => b.total - a.total || a.id - b.id,
  );
  const total = ranked.reduce((sum, r) => sum + r.total, 0);
  const rows = showAll ? ranked : ranked.slice(0, 8);
  const shownTotal = rows.reduce((sum, r) => sum + r.total, 0);
  let accumulated = 0;
  return {
    total,
    shownTotal,
    count: ranked.length,
    rows: rows.map((r) => {
      accumulated += r.total;
      return {
        ...r,
        share: total === 0 ? null : (r.total / total) * 100,
        cumulative: shownTotal === 0 ? null : (accumulated / shownTotal) * 100,
      };
    }),
  };
}
