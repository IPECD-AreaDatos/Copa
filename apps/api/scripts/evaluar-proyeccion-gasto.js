'use strict';

const { buildFilters, buildWhere, RUBRO_CASE_SQL } = require('../services/gasto-desagregado');
const { currentPeriod } = require('../services/gasto-periodo');

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const serialMonth = (year, month) => year * 12 + month - 1;

function logTrend(history) {
    if (history.some((value) => !(value > 0))) return null;
    const logged = history.map(Math.log);
    const center = (logged.length - 1) / 2;
    const average = mean(logged);
    const variance = logged.reduce((sum, _, index) => sum + (index - center) ** 2, 0);
    const slope = logged.reduce((sum, value, index) => sum + (index - center) * (value - average), 0) / variance;
    const forecast = Math.exp(average + slope * (logged.length - center));
    return Number.isFinite(forecast) ? forecast : null;
}

function evaluate(rows, year, until) {
    const rubros = new Map();
    for (const { anio, mes, rubro, total } of rows) {
        const index = serialMonth(Number(anio), Number(mes));
        const series = rubros.get(rubro) ?? new Map();
        series.set(index, Number(total));
        rubros.set(rubro, series);
    }
    const errors = { tres_altos: 0, tres_recientes: 0, estacional_ajustado: 0, tendencia_log_lineal: 0 };
    const observedMonths = new Set();
    const observedRubros = new Set();
    let sumObserved = 0;
    let count = 0;
    for (const [rubro, series] of rubros) {
        for (let mes = 4; mes <= until; mes++) {
            const index = serialMonth(year, mes);
            const actual = series.get(index);
            const fiscalHistory = Array.from({ length: mes - 1 }, (_, i) => series.get(serialMonth(year, i + 1)));
            const recent = fiscalHistory.slice(-3);
            const previousRecent = recent.map((_, i) => series.get(index - 15 + i));
            const prior = series.get(index - 12);
            const trend = logTrend(Array.from({ length: 12 }, (_, i) => series.get(index - 12 + i)));
            if (!Number.isFinite(actual) || !fiscalHistory.every(Number.isFinite)
                || !previousRecent.every(Number.isFinite) || !(mean(previousRecent) > 0)
                || !Number.isFinite(prior) || trend === null) continue;
            const forecasts = {
                tres_altos: mean(fiscalHistory.toSorted((a, b) => b - a).slice(0, 3)),
                tres_recientes: mean(recent),
                estacional_ajustado: prior * mean(recent) / mean(previousRecent),
                tendencia_log_lineal: trend,
            };
            count++;
            observedMonths.add(mes);
            observedRubros.add(rubro);
            sumObserved += Math.abs(actual);
            for (const [method, forecast] of Object.entries(forecasts)) {
                errors[method] += Math.abs(actual - forecast);
            }
        }
    }
    return {
        observaciones_rubro_mes: count,
        meses_evaluados: [...observedMonths].sort((a, b) => a - b),
        rubros_evaluados: [...observedRubros].sort(),
        error_absoluto_ponderado_pct: Object.fromEntries(Object.entries(errors)
            .map(([method, error]) => [method, sumObserved > 0 ? Number((100 * error / sumObserved).toFixed(2)) : null])),
    };
}

async function main() {
    const [currentYear, currentMonth] = currentPeriod().split('-').map(Number);
    const anio = process.argv[2] === undefined ? currentYear : Number(process.argv[2]);
    if (!Number.isInteger(anio) || anio < 2000 || anio > currentYear) {
        throw new Error('Indicá un año fiscal válido.');
    }
    const mesHasta = anio === currentYear ? currentMonth - 1 : 12;
    if (mesHasta < 4) throw new Error('La evaluación requiere al menos cuatro meses cerrados.');
    const filters = buildFilters({ anio, mesDesde: 1, mesHasta: 12, fuente: '10', estado: 'Ordenado' });
    const where = buildWhere(filters, { comparePreviousYear: true });
    const db = require('../db');
    db.pool.options.options = '-c default_transaction_read_only=on -c statement_timeout=30000';
    try {
        const start = performance.now();
        const { rows } = await db.query(`
            SELECT anio, mes, ${RUBRO_CASE_SQL} AS rubro, SUM(val)::numeric AS total
            FROM copa_gastos_fte
            WHERE ${where.text} AND partid <> 100 AND (anio < $1 OR mes <= $${where.params.length + 1})
            GROUP BY 1, 2, 3
        `, [...where.params, mesHasta]);
        const queried = performance.now();
        const result = evaluate(rows, anio, mesHasta);
        console.log(JSON.stringify({
            anio, fuente: 10, estado: 'Ordenado', ...result,
            consulta_ms: Math.round(queried - start), calculo_ms: Math.round(performance.now() - queried),
        }, null, 2));
    } finally {
        await db.pool.end();
    }
}

if (require.main === module) main().catch((error) => {
    console.error('No se pudo evaluar la proyección:', error.code || error.message);
    process.exitCode = 1;
});
