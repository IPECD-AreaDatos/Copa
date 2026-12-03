const { readFile } = require('node:fs/promises');
const path = require('node:path');

async function loadProvisionedExpense(file = process.env.COPA_PROVISIONADO_FILE || path.join(__dirname, '../data/gasto-provisionado.local.json')) {
    try {
        const report = JSON.parse(await readFile(file, 'utf8'));
        const { monto, fecha_corte, fuente } = report;
        const date = new Date(fecha_corte);
        if (!Number.isFinite(monto) || monto < 0 || typeof fecha_corte !== 'string'
            || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== fecha_corte
            || typeof fuente !== 'string' || !fuente.trim()) {
            throw new Error('Formato de reporte inválido');
        }
        return { monto, fecha_corte, fuente: fuente.trim() };
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('No se pudo leer el gasto provisionado:', error.code || 'formato_invalido');
        return null;
    }
}

module.exports = { loadProvisionedExpense };
