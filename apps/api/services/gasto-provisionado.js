const { readFile, writeFile, rename, rm } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const reportFile = () => process.env.COPA_PROVISIONADO_FILE || path.join(__dirname, '../data/gasto-provisionado.local.json');

function parseProvisionedExpense(report) {
    const { monto, fecha_corte, fuente } = report ?? {};
    const date = typeof fecha_corte === 'string' ? new Date(fecha_corte) : new Date(NaN);
    if (!Number.isFinite(monto) || monto < 0 || typeof fecha_corte !== 'string'
        || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== fecha_corte
        || typeof fuente !== 'string' || !fuente.trim()) {
        const error = new Error('Ingresá el monto acumulado en pesos, una fecha de corte válida y el nombre del informe.');
        error.statusCode = 400;
        throw error;
    }
    return { monto, fecha_corte, fuente: fuente.trim() };
}

async function loadProvisionedExpense(file = reportFile()) {
    try {
        return parseProvisionedExpense(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('No se pudo leer el gasto provisionado:', error.code || 'formato_invalido');
        return null;
    }
}

async function saveProvisionedExpense(input, file = reportFile()) {
    const report = parseProvisionedExpense(input);
    const temp = path.join(path.dirname(file), `.copa-provisionado-${randomUUID()}.tmp`);
    try {
        await writeFile(temp, JSON.stringify(report) + '\n', { flag: 'wx', mode: 0o600 });
        await rename(temp, file);
        return report;
    } finally {
        await rm(temp, { force: true }).catch(() => {});
    }
}

module.exports = { loadProvisionedExpense, saveProvisionedExpense };
