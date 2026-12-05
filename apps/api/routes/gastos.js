const express = require('express');
const { buildMinisterialAnalysis } = require('../services/gasto-ministerial');
const router = express.Router();
const db = require('../db'); // datos_tablero
const { currentPeriod, latestCompletePeriod } = require('../services/gasto-periodo');
const { buildEconomicPosition } = require('../services/gasto-posicion');
const { canAccessEconomicPosition } = require('../services/gasto-economic-access');
const { loadProvisionedExpense } = require('../services/gasto-provisionado');
const { createInflationResolver } = require('../services/inflation-resolver');
const { ROP_MONTHLY_QUERY } = require('../services/rop-source');
const authMiddleware = require('../middleware/auth');
const allowUsers = require('../middleware/allow-users');
const { institutionCodes, institutionWhere, scopeDetailedFilters, validateNamedInstitution } = require('../services/user-access');
const { archive: EXCEL_ARCHIVE } = require('../services/gasto-excel-analysis');
const {
    DEFAULT_LOOKBACK_MONTHS,
    DEFAULT_TOLERANCE,
    resolvePeriodCompleteness,
    resolveVariableCompleteness,
} = require('../services/completeness-resolver');
const {
    ESTADO_LABELS,
    FUENTE_LABELS,
    RUBRO_CASE_SQL,
    buildChapterRows,
    buildFilters,
    buildJurisdictionRows,
    buildJurisdictionRubroRows,
    buildJurisdictionSubpartidaRows,
    buildMonthlyRubroRows,
    buildRubroRows,
    buildSubpartidaRows,
    buildWhere,
    isSnapshotState,
    mapJurisdiccion,
    mapPartida,
    numberValue,
} = require('../services/gasto-desagregado');

const GASTO_VARIABLES = ['credito_vigente', 'comprometido', 'ordenado'];
const canViewGastosExcel = allowUsers(
    'gcorrales',
    'hgrachot',
    'dinsaurralde',
    'fgonzalez',
    'jgazzo',
    'admin',
);
const canViewGastosDesagregados = (req, res, next) => institutionCodes(req)
    ? next() : canViewGastosExcel(req, res, next);

function requireEconomicPosition(req, res, next) {
    if (canAccessEconomicPosition(req.user)) return next();
    return res.status(403).json({ message: 'Posición económica requiere una cuenta habilitada en Copa.' });
}

async function detailedPeriod(access) {
    const result = await db.query(`
        SELECT anio, mes, tipo_de_g, COUNT(*)::int AS row_count
        FROM copa_gastos_fte WHERE ${access.text}
        AND tipo_de_g IN ('Comprometido', 'Ordenado', 'Cred Vig')
        GROUP BY anio, mes, tipo_de_g
    `, access.params);
    return latestCompletePeriod(result.rows);
}

async function detailedOptions(access) {
    const result = await db.query(`
        SELECT
            ARRAY_AGG(DISTINCT anio ORDER BY anio) AS years,
            ARRAY_AGG(DISTINCT codigo_fuente ORDER BY codigo_fuente) AS sources,
            ARRAY_AGG(DISTINCT tipo_de_g ORDER BY tipo_de_g) AS states,
            ARRAY_AGG(DISTINCT jurisdiccion ORDER BY jurisdiccion) AS jurisdictions,
            ARRAY_AGG(DISTINCT partid ORDER BY partid) AS partidas
        FROM copa_gastos_fte WHERE ${access.text}
    `, access.params);
    const row = result.rows[0] || {};
    return {
        years: row.years || [],
        fuentes: (row.sources || []).map((codigo) => ({
            codigo: Number(codigo),
            nombre: FUENTE_LABELS[Number(codigo)] || `Fuente ${codigo}`,
        })),
        estados: (row.states || []).map((estado) => ({
            codigo: estado,
            nombre: ESTADO_LABELS[estado] || estado,
        })),
        jurisdicciones: (row.jurisdictions || []).map(mapJurisdiccion),
        partidas: (row.partidas || []).map(mapPartida),
    };
}

const JURISDICCION_ALIASES = {
    'ADMINIST. DE OBRAS SANITARIAS DE': 'ADMINISTRACIÓN DE OBRAS SANITARIAS DE CORRIENTES',
    'AGENCIA CORRENTINA DE BIENES DEL': 'AGENCIA CORRENTINA DE BIENES DEL ESTADO',
    'CENTRO DE ONCOLOGIA "ANNA ROCCA DE': "CENTRO DE ONCOLOGIA 'ANNA ROCCA DE BONATTI'",
    '"CENTRO DE ONCOLOGIA ""ANNA ROCCA DE"': "CENTRO DE ONCOLOGIA 'ANNA ROCCA DE BONATTI'",
    'DIRECCION PROVINCIAL DE ENERGIA DE': 'DIRECCIÓN PROVINCIAL DE ENERGIA DE CORRIENTES',
    'DIRECCION PROVINCIAL DE VIALIDAD': 'DIRECCIÓN PROVINCIAL DEL VIALIDAD',
    'INSTITUTO CORRENTINO DEL AGUA Y DEL': 'INSTITUTO CORRENTINO DEL AGUA Y DEL AMBIENTE',
    'INSTITUTO DE DESARROLLO RURAL DE': 'INSTITUTO DE DESARROLLO RURAL DE CORRIENTES',
    'MINISTERIO DE COORDINACION Y': 'MINISTERIO DE COORDINACIÓN Y PLANIFICACIÓN',
    'MINISTERIO DE EDUCACION': 'MINISTERIO DE EDUCACIÓN',
    'MINISTERIO DE INDUSTRIA TRABAJO Y': 'MINISTERIO DE INDUSTRIA TRABAJO Y COMERCIO',
    'MINISTERIO DE JUSTICIA Y DERECHOS': 'MINISTERIO DE JUSTICIA Y DERECHOS HUMANOS',
    'MINISTERIO DE OBRAS Y SERVICIOS PUBLICOS': 'MINISTERIO DE OBRAS Y SERVICIOS PÚBLICOS',
    'MINISTERIO DE PRODUCCION': 'MINISTERIO DE PRODUCCIÓN',
    'MINISTERIO DE SALUD PUBLICA': 'MINISTERIO DE SALUD PÚBLICA',
};

function canonizeJurisdiccion(raw) {
    const key = String(raw || '').trim().toUpperCase();
    return JURISDICCION_ALIASES[key] || String(raw || '').trim();
}

function gastoVariableKey(raw) {
    const normalized = String(raw || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, '_');
    return GASTO_VARIABLES.includes(normalized) ? normalized : null;
}

/**
 * Obtiene el resumen de gastos agrupados.
 * Soporta filtros por jurisdicción, partida, fuente y estado.
 */
router.get('/resumen', authMiddleware, async (req, res) => {
    try {
        const { jurisdiccion, partida, fuente, estado } = req.query;
        validateNamedInstitution(req, jurisdiccion);
        const accessWhere = institutionWhere(req);
        
        let query = `SELECT * FROM v_gastos_agrupados WHERE ${accessWhere.text}`;
        const params = [...accessWhere.params];

        if (jurisdiccion) {
            params.push(jurisdiccion);
            query += ` AND jurisdiccion = $${params.length}`;
        }
        if (partida) {
            params.push(partida);
            query += ` AND partida = $${params.length}`;
        }
        if (fuente) {
            params.push(fuente);
            query += ` AND fuente = $${params.length}`;
        }
        if (estado) {
            params.push(estado);
            query += ` AND estado = $${params.length}`;
        }

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        if (err.statusCode === 403) return res.status(403).json({ message: err.message });
        console.error('Error al consultar gastos:', err.message);
        res.status(500).json({ message: 'Error al obtener datos de gastos' });
    }
});

/**
 * Obtiene las opciones únicas para los filtros.
 */
router.get('/filtros', authMiddleware, async (req, res) => {
    try {
        const where = institutionWhere(req);
        const [jurisdicciones, partidas, fuentes, estados] = await Promise.all(
            ['jurisdiccion', 'partida', 'fuente', 'estado'].map((column) => db.query(
                `SELECT DISTINCT ${column} FROM v_gastos_agrupados WHERE ${where.text} ORDER BY 1`, where.params,
            )),
        );

        res.json({
            jurisdicciones: jurisdicciones.rows.map(r => r.jurisdiccion),
            partidas: partidas.rows.map(r => r.partida),
            fuentes: fuentes.rows.map(r => r.fuente),
            estados: estados.rows.map(r => r.estado)
        });
    } catch (err) {
        console.error('Error al obtener filtros de gastos:', err.message);
        res.status(500).json({ message: 'Error al obtener opciones de filtros' });
    }
});

/**
 * Desglose de gastos por fuente, jurisdicción, partida y subpartida.
 * La consulta trabaja sobre copa_gastos_fte en el grano de la base detallada
 * y devuelve agregados para evitar enviar cientos de miles de filas al cliente.
 */
router.get('/desagregados/excel/:id', authMiddleware, (req, res, next) => {
    // Original workbooks can contain data from several institutions on one sheet.
    if (institutionCodes(req)) return res.status(403).json({ message: 'Archivo reservado al acceso general' });
    return canViewGastosExcel(req, res, next);
}, (req, res) => {
    const sheet = EXCEL_ARCHIVE.books.flatMap((book) => book.sheets).find((s) => s.id === req.params.id);
    if (!sheet) return res.status(404).json({ message: 'Hoja no encontrada' });
    res.json(sheet);
});

router.get('/desagregados/periodo-predeterminado', authMiddleware, canViewGastosDesagregados, async (req, res) => {
    try {
        const period = await detailedPeriod(institutionWhere(req, { numeric: true }));
        if (!period) return res.status(404).json({ message: 'No hay un mes completo de gastos disponible.' });
        return res.json(period);
    } catch (err) {
        console.error('Error al resolver el corte de gastos:', err.message);
        return res.status(500).json({ message: 'No se pudo determinar el último mes completo.' });
    }
});

router.get('/desagregados/posicion-economica/filtros', authMiddleware, requireEconomicPosition, async (req, res) => {
    try {
        const access = institutionWhere(req, { numeric: true });
        const [period, available] = await Promise.all([detailedPeriod(access), detailedOptions(access)]);
        if (!period) return res.status(404).json({ message: 'No hay un mes completo de gastos disponible.' });
        return res.json({ period, available });
    } catch (err) {
        console.error('Error al consultar los filtros de posición económica:', err.message);
        return res.status(500).json({ message: 'No se pudieron cargar los filtros de posición económica.' });
    }
});

router.get('/desagregados/posicion-economica', authMiddleware, requireEconomicPosition, async (req, res) => {
    try {
        const filters = scopeDetailedFilters(req, buildFilters(req.query));
        if (isSnapshotState(filters)) return res.status(400).json({ message: 'Seleccione Comprometido u Ordenado para comparar gastos e ingresos.' });
        const where = buildWhere(filters);
        const [expenses, ron, rop, provisionado] = await Promise.all([
            db.query(`SELECT mes, SUM(val)::numeric AS total FROM copa_gastos_fte WHERE ${where.text} GROUP BY mes ORDER BY mes`, where.params),
            db.query(`SELECT EXTRACT(YEAR FROM fecha)::int AS anio, EXTRACT(MONTH FROM fecha)::int AS mes,
                SUM(total_general::numeric) AS ron_bruto FROM copa_recursos_origen_nacional
                WHERE EXTRACT(YEAR FROM fecha) BETWEEN $1 - 1 AND $1 GROUP BY 1, 2`, [filters.anio]),
            db.query(`SELECT * FROM (${ROP_MONTHLY_QUERY}) AS rop WHERE anio BETWEEN $1 - 1 AND $1`, [filters.anio]),
            loadProvisionedExpense(),
        ]);
        return res.json({ ...buildEconomicPosition(filters, expenses.rows, ron.rows, rop.rows), provisionado });
    } catch (err) {
        if (err.statusCode === 400 || err.statusCode === 403) return res.status(err.statusCode).json({ message: err.message });
        console.error('Error al consultar la posición económica:', err.message);
        return res.status(500).json({ message: 'No se pudo cargar la comparación de gastos e ingresos.' });
    }
});

router.get('/desagregados/evolucion-real', authMiddleware, canViewGastosDesagregados, async (req, res) => {
    try {
        const filters = scopeDetailedFilters(req, buildFilters(req.query));
        if (isSnapshotState(filters)) return res.json([]);
        const where = buildWhere(filters, { comparePreviousYear: true });
        const [result, inflation] = await Promise.all([
            db.query(`SELECT anio, mes, SUM(val)::numeric AS total FROM copa_gastos_fte
                WHERE ${where.text}
                GROUP BY anio, mes ORDER BY anio, mes`, where.params),
            createInflationResolver(),
        ]);
        const actualPeriod = currentPeriod();
        const previousYear = new Map(result.rows.filter((row) => Number(row.anio) === filters.anio - 1)
            .map((row) => [Number(row.mes), Number(row.total)]));

        return res.json(result.rows.filter((row) => Number(row.anio) === filters.anio).map((row) => {
            const mes = Number(row.mes);
            const periodo = `${filters.anio}-${String(mes).padStart(2, '0')}`;
            const previous = previousYear.get(mes);
            const ipc = inflation.resolveYearOverYear(periodo);
            const comparable = periodo < actualPeriod && previous > 0 && ipc.yoyRate !== null;
            return {
                mes,
                variacion: comparable ? (Number(row.total) / previous / (1 + ipc.yoyRate) - 1) * 100 : null,
                ipc_source: comparable ? ipc.source : 'unavailable',
            };
        }));
    } catch (err) {
        if (err.statusCode === 400 || err.statusCode === 403) return res.status(err.statusCode).json({ message: err.message });
        console.error('Error al consultar la variación real del gasto:', err.code || 'query_failed');
        return res.status(503).json({ message: 'Variación real momentáneamente indisponible.' });
    }
});

router.get('/desagregados', authMiddleware, canViewGastosDesagregados, async (req, res) => {
    try {
        const filters = scopeDetailedFilters(req, buildFilters(req.query));
        const accessWhere = institutionWhere(req, { numeric: true });
        let effectiveFilters = filters;
        let snapshotMonth = null;
        const requestedWhere = buildWhere(filters);

        if (isSnapshotState(filters)) {
            const snapshotResult = await db.query(`
                SELECT MAX(mes)::int AS snapshot_month
                FROM copa_gastos_fte
                WHERE ${requestedWhere.text}
            `, requestedWhere.params);
            snapshotMonth = snapshotResult.rows[0]?.snapshot_month ?? null;
            if (snapshotMonth !== null) {
                effectiveFilters = {
                    ...filters,
                    mesDesde: Number(snapshotMonth),
                    mesHasta: Number(snapshotMonth),
                };
            }
        }

        const where = buildWhere(effectiveFilters);
        const from = `FROM copa_gastos_fte WHERE ${where.text}`;
        const budgetWhere = buildWhere({ ...filters, estados: ['Cred Ori', 'Cred Vig'] });
        const budgetFrom = `FROM copa_gastos_fte WHERE ${budgetWhere.text}`;
        const snapshot = isSnapshotState(filters);
        const projectionWhere = buildWhere({ ...filters, mesDesde: 1 });
        const includesPayroll = !filters.partidas?.length || filters.partidas.includes(100);
        const payrollWhere = !snapshot && includesPayroll
            ? buildWhere({ ...filters, mesDesde: 1, partidas: [100], estados: ['Ordenado', 'Pagado'] })
            : null;
        const monthlyByJurisdiction = `SELECT jurisdiccion, mes, ${RUBRO_CASE_SQL} AS rubro,
            SUM(val)::numeric AS total FROM copa_gastos_fte`;

        const [
            chaptersResult,
            subpartidasResult,
            jurisdictionsResult,
            monthlyResult,
            coverageResult,
            available,
            rubrosResult,
            jurisdictionRubrosResult,
            monthlyRubrosResult,
            jurisdictionSubpartidasResult,
            budgetResult,
            monthlyJurisdictionRubrosResult,
            yearToDateResult,
            monthlyCreditsResult,
            payrollResult,
        ] = await Promise.all([
            db.query(`
                SELECT partid,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count,
                       COUNT(DISTINCT sub_partid)::int AS subpartidas
                ${from}
                GROUP BY partid
                ORDER BY partid
            `, where.params),
            db.query(`
                SELECT partid,
                       sub_partid,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count,
                       COUNT(DISTINCT jurisdiccion)::int AS jurisdicciones
                ${from}
                GROUP BY partid, sub_partid
                ORDER BY partid, ABS(SUM(val)) DESC, sub_partid
            `, where.params),
            db.query(`
                SELECT jurisdiccion,
                       partid,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count
                ${from}
                GROUP BY jurisdiccion, partid
                ORDER BY jurisdiccion, partid
            `, where.params),
            db.query(`
                SELECT mes,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count
                ${from}
                GROUP BY mes
                ORDER BY mes
            `, where.params),
            db.query(`
                SELECT COUNT(*)::int AS raw_rows,
                       COALESCE(SUM(val), 0)::numeric AS total
                ${from}
            `, where.params),
            detailedOptions(accessWhere),
            db.query(`
                SELECT ${RUBRO_CASE_SQL} AS rubro,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count,
                       COUNT(DISTINCT partid)::int AS partidas,
                       COUNT(DISTINCT sub_partid)::int AS subpartidas
                ${from}
                GROUP BY 1
                ORDER BY 1
            `, where.params),
            db.query(`
                SELECT jurisdiccion,
                       ${RUBRO_CASE_SQL} AS rubro,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count,
                       COUNT(DISTINCT partid)::int AS partidas,
                       COUNT(DISTINCT sub_partid)::int AS subpartidas
                ${from}
                GROUP BY 1, 2
                ORDER BY jurisdiccion, rubro
            `, where.params),
            db.query(`
                SELECT mes,
                       ${RUBRO_CASE_SQL} AS rubro,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count
                ${from}
                GROUP BY mes, rubro
                ORDER BY mes, rubro
            `, where.params),
            db.query(`
                SELECT jurisdiccion,
                       partid,
                       sub_partid,
                       SUM(val)::numeric AS total,
                       COUNT(*)::int AS row_count,
                       COUNT(DISTINCT mes)::int AS months
                ${from}
                GROUP BY jurisdiccion, partid, sub_partid
                ORDER BY jurisdiccion, ABS(SUM(val)) DESC, partid, sub_partid
            `, where.params),
            db.query(`
                SELECT jurisdiccion, MAX(mes)::int AS mes,
                       SUM(val) FILTER (WHERE tipo_de_g = 'Cred Ori')::numeric AS original,
                       SUM(val) FILTER (WHERE tipo_de_g = 'Cred Vig')::numeric AS vigente
                ${budgetFrom}
                AND mes = (SELECT MAX(mes) ${budgetFrom})
                GROUP BY jurisdiccion
                ORDER BY jurisdiccion
            `, budgetWhere.params),
            db.query(`${monthlyByJurisdiction} WHERE ${where.text} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, where.params),
            !snapshot && filters.mesDesde > 1
                ? db.query(`${monthlyByJurisdiction} WHERE ${projectionWhere.text} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, projectionWhere.params)
                : null,
            snapshot ? null : db.query(`${monthlyByJurisdiction} WHERE ${budgetWhere.text}
                AND tipo_de_g = 'Cred Vig' GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, budgetWhere.params),
            payrollWhere ? db.query(`
                SELECT jurisdiccion, mes, tipo_de_g, SUM(val)::numeric AS total
                FROM copa_gastos_fte WHERE ${payrollWhere.text}
                GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
            `, payrollWhere.params) : null,
        ]);

        const chapterRows = buildChapterRows(chaptersResult.rows);
        const subpartidaRows = buildSubpartidaRows(subpartidasResult.rows, chapterRows);
        const jurisdictionRows = buildJurisdictionRows(jurisdictionsResult.rows);
        const rubroRows = buildRubroRows(rubrosResult.rows);
        const jurisdictionRubroRows = buildJurisdictionRubroRows(jurisdictionRubrosResult.rows);
        const monthlyRubroRows = buildMonthlyRubroRows(monthlyRubrosResult.rows);
        const jurisdictionSubpartidaRows = buildJurisdictionSubpartidaRows(jurisdictionSubpartidasResult.rows);
        const coverage = coverageResult.rows[0] || { raw_rows: 0, total: 0 };
        const unmappedJurisdictions = available.jurisdicciones
            .filter((jurisdiccion) => !jurisdiccion.mapeada)
            .map((jurisdiccion) => jurisdiccion.codigo);
        const selectedTotal = numberValue(coverage.total);
        const rubroTotal = rubroRows.reduce((sum, row) => sum + row.total, 0);
        const jurisdictionRubroTotal = jurisdictionRubroRows.reduce((sum, row) => sum + row.total, 0);
        const chapterTotal = chapterRows.reduce((sum, row) => sum + row.total, 0);
        const roundDifference = (left, right) => Number((left - right).toFixed(2));
        const monthlyJurisdictionRubros = (rows) => rows.map((r) => ({
            ...mapJurisdiccion(r.jurisdiccion), mes: Number(r.mes),
            rubro: { codigo: r.rubro }, total: numberValue(r.total),
        }));

        res.json({
            meta: {
                access: req.user?.access,
                source_table: 'copa_gastos_fte',
                grain: 'mes, año, jurisdicción, fuente, programa, subprofesional, proyecto, obra, partida, subpartida y estado',
                requested: filters,
                selected: effectiveFilters,
                is_snapshot: isSnapshotState(filters),
                snapshot_month: snapshotMonth === null ? null : Number(snapshotMonth),
                available,
                unmapped_jurisdictions: unmappedJurisdictions,
                raw_rows: Number(coverage.raw_rows || 0),
                grouped_rows: subpartidaRows.length,
                jurisdiction_account_rows: jurisdictionSubpartidaRows.length,
                response_at: new Date().toISOString(),
                requested_months: filters.mesHasta - filters.mesDesde + 1,
                missing_months: Array.from({ length: filters.mesHasta - filters.mesDesde + 1 }, (_, i) => filters.mesDesde + i)
                    .filter((mes) => !monthlyResult.rows.some((r) => Number(r.mes) === mes)),
            },
            total: selectedTotal,
            chapters: chapterRows,
            subpartidas: subpartidaRows,
            jurisdicciones: jurisdictionRows,
            monthly: monthlyResult.rows.map((row) => ({
                mes: Number(row.mes),
                total: numberValue(row.total),
                filas: Number(row.row_count || 0),
            })),
            rubros: rubroRows,
            jurisdicciones_rubros: jurisdictionRubroRows,
            monthly_rubros: monthlyRubroRows,
            monthly_jurisdicciones_rubros: monthlyJurisdictionRubros(monthlyJurisdictionRubrosResult.rows),
            ...(yearToDateResult ? { ejecucion_hasta_corte: monthlyJurisdictionRubros(yearToDateResult.rows) } : {}),
            ...(monthlyCreditsResult ? { creditos_vigentes: monthlyJurisdictionRubros(monthlyCreditsResult.rows) } : {}),
            ...(payrollResult ? { personal_ejecucion: payrollResult.rows.map((row) => ({
                ...mapJurisdiccion(row.jurisdiccion), mes: Number(row.mes), estado: row.tipo_de_g,
                rubro: { codigo: 'personal' }, total: numberValue(row.total),
            })) } : {}),
            jurisdiccion_subpartidas: jurisdictionSubpartidaRows,
            ministerial_analysis: buildMinisterialAnalysis(jurisdictionSubpartidaRows, institutionCodes(req)),
            modificaciones_presupuestarias: budgetResult.rows.map((r) => ({
                ...mapJurisdiccion(r.jurisdiccion), mes: r.mes,
                original: r.original === null ? null : numberValue(r.original),
                vigente: r.vigente === null ? null : numberValue(r.vigente),
                modificacion: r.original === null || r.vigente === null ? null : roundDifference(numberValue(r.vigente), numberValue(r.original)),
            })),
            controles: {
                total_vs_capitulos: roundDifference(selectedTotal, chapterTotal),
                total_vs_rubros: roundDifference(selectedTotal, rubroTotal),
                total_vs_jurisdicciones_rubros: roundDifference(selectedTotal, jurisdictionRubroTotal),
            },
        });
    } catch (err) {
        if (err.statusCode === 400 || err.statusCode === 403) {
            return res.status(err.statusCode).json({ message: err.message });
        }
        console.error('Error al consultar gastos desagregados:', err.message);
        return res.status(500).json({ message: 'Error al obtener el desglose de gastos' });
    }
});

/**
 * Clasifica la completitud del módulo Gasto por variable y por fecha.
 *
 * Los montos pueden bajar legítimamente, por eso la señal comparativa es la
 * cantidad de registros cargados por estado. Cada estado es completo cuando
 * alcanza al menos el 90% del máximo observado previamente en el mismo año.
 * La fecha sólo es completa cuando sus tres variables lo son.
 */
router.get('/completeness', authMiddleware, async (req, res) => {
    try {
        const where = institutionWhere(req);
        const result = await db.query(`
            SELECT
                TO_CHAR(periodo, 'YYYY-MM') AS periodo,
                estado,
                COUNT(*)::int AS row_count
            FROM copa_gastos
            WHERE ${where.text}
            GROUP BY 1, 2
            ORDER BY 1, 2
        `, where.params);

        const countsByVariable = Object.fromEntries(
            GASTO_VARIABLES.map((variable) => [variable, {}]),
        );
        const periodIds = new Set();

        result.rows.forEach((row) => {
            const variable = gastoVariableKey(row.estado);
            if (!variable) return;
            periodIds.add(row.periodo);
            countsByVariable[variable][row.periodo] = Number(row.row_count);
        });

        const periods = {};
        let defaultPeriodId = null;
        [...periodIds].sort().forEach((currentPeriodId) => {
            const variableResults = Object.fromEntries(
                GASTO_VARIABLES.map((variable) => [
                    variable,
                    resolveVariableCompleteness(currentPeriodId, countsByVariable[variable], {
                        lookbackMonths: DEFAULT_LOOKBACK_MONTHS,
                        tolerance: DEFAULT_TOLERANCE,
                        comparison: 'maximum',
                        sameCalendarYear: true,
                    }),
                ]),
            );
            const isComplete = resolvePeriodCompleteness(variableResults);

            periods[currentPeriodId] = {
                is_complete: isComplete,
                variables: Object.fromEntries(
                    Object.entries(variableResults).map(([variable, value]) => [
                        variable,
                        {
                            is_complete: value.isComplete,
                            observed_rows: value.currentValue,
                            minimum_rows: value.minimumCompleteValue === null
                                ? null
                                : Math.ceil(value.minimumCompleteValue),
                        },
                    ]),
                ),
            };
            if (isComplete) defaultPeriodId = currentPeriodId;
        });

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.json({
            meta: {
                default_period_id: defaultPeriodId,
                comparison: 'maximum_previous_periods_same_year',
                threshold_pct: (1 - DEFAULT_TOLERANCE) * 100,
            },
            periods,
        });
    } catch (err) {
        console.error('Error al clasificar la completitud de gastos:', err.message);
        res.status(500).json({ message: 'Error al obtener completitud de gastos' });
    }
});

/**
 * Obtiene todos los registros de gastos para el dashboard.
 * Formateado como el antiguo gasto_data.json
 */
router.get('/all-data', authMiddleware, async (req, res) => {
    try {
        const where = institutionWhere(req);
        const result = await db.query(`
            SELECT 
                TO_CHAR(periodo, 'YYYY-MM') as periodo, 
                jurisdiccion, 
                tipo_financ, 
                partida, 
                estado, 
                monto 
            FROM copa_gastos 
            WHERE ${where.text}
            ORDER BY periodo DESC
        `, where.params);
        // El frontend espera un array de objetos GastoRow con monto como número
        const rows = result.rows.map(r => ({
            ...r,
            jurisdiccion: canonizeJurisdiccion(r.jurisdiccion),
            monto: parseFloat(r.monto)
        }));
        res.json(rows);
    } catch (err) {
        console.error('Error al obtener todos los gastos:', err.message);
        res.status(500).json({ message: 'Error al obtener datos' });
    }
});

module.exports = router;
