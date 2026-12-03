import { useEffect, useState } from "react";
import { fetchWithAuth } from "@/lib/api";
import { formatPctOneDecimal } from "@/lib/gasto/logic";

type Quote = { fecha: string; valor: number };
type Market = { dolar: Quote | null; brent: Quote | null };
const number = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function HomeMacroIndicators({ ipc, period, rem }: {
  ipc?: number | null;
  period?: string;
  rem?: boolean;
}) {
  const [market, setMarket] = useState<Market | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchWithAuth("/copa/copa-api/api/dashboard/home/mercado", { signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<Market> : { dolar: null, brent: null })
      .then((data) => { if (!controller.signal.aborted) setMarket(data); })
      .catch(() => { if (!controller.signal.aborted) setMarket({ dolar: null, brent: null }); });
    return () => controller.abort();
  }, []);

  const date = (quote?: Quote | null) => quote?.fecha.split("-").reverse().join("/");
  return (
    <section className="section-group" aria-label="Contexto macroeconómico">
      <dl className="home-macro-indicators">
        <div>
          <dt>Inflación nacional interanual</dt>
          <dd>{ipc == null ? "Sin dato" : formatPctOneDecimal(ipc)}</dd>
          <small>{period ? `${period} · ` : ""}{rem ? "Estimación REM · BCRA" : "IPC · INDEC"}</small>
        </div>
        <div>
          <dt>Dólar vendedor minorista</dt>
          <dd>{market?.dolar ? `${number.format(market.dolar.valor)} ARS/USD` : market ? "Sin cotización" : "Consultando…"}</dd>
          <small>{market?.dolar && `${date(market.dolar)} · `}<a href="https://www.bcra.gob.ar/catalogo_de_datos/principales-variables-monetarias-y-financieras/">BCRA</a></small>
        </div>
        <div>
          <dt>Petróleo Brent</dt>
          <dd>{market?.brent ? `USD ${number.format(market.brent.valor)}/barril` : market ? "Sin cotización" : "Consultando…"}</dd>
          <small>{market?.brent && `${date(market.brent)} · `}<a href="https://fred.stlouisfed.org/series/DCOILBRENTEU">EIA vía FRED</a></small>
        </div>
      </dl>
    </section>
  );
}
