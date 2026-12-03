const DOLLAR_URL = 'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias?idVariable=4';
const BRENT_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DCOILBRENTEU';
let cached;

function quote(fecha, valor) {
    return /^\d{4}-\d{2}-\d{2}$/.test(fecha) && Number.isFinite(valor) && valor > 0
        ? { fecha, valor }
        : null;
}

async function latestDollar() {
    const response = await fetch(DOLLAR_URL, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const { results } = await response.json();
    const record = results?.find((result) => result.idVariable === 4);
    return record ? quote(record.ultFechaInformada, Number(record.ultValorInformado)) : null;
}

async function latestBrent() {
    const start = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const response = await fetch(`${BRENT_URL}&cosd=${start}`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    const rows = (await response.text()).trim().split(/\r?\n/);
    for (const line of rows.reverse()) {
        const [date, value] = line.split(',');
        const result = quote(date, Number(value));
        if (result) return result;
    }
    return null;
}

async function loadMarketIndicators() {
    const now = Date.now();
    if (cached && now < cached.expires) return cached.result;
    const result = Promise.all([latestDollar().catch(() => null), latestBrent().catch(() => null)])
        .then(([dolar, brent]) => {
            cached.expires = Date.now() + (dolar && brent ? 60 : 5) * 60 * 1000;
            return { dolar, brent };
        });
    cached = { expires: now + 10000, result };
    return result;
}

module.exports = { loadMarketIndicators };
