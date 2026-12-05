import { useEffect, useState, type FormEvent } from "react";
import { fetchWithAuth } from "@/lib/api";
import styles from "./DataStatusDashboard.module.css";

type Report = { monto: number; fecha_corte: string; fuente: string };
const PROVISION_URL = "/copa/copa-api/api/admin/gasto-provisionado";
const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" });

async function reportRequest(init?: RequestInit): Promise<{ provisionado: Report | null }> {
  const response = await fetchWithAuth(PROVISION_URL, init);
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.message ?? "No se pudo consultar el gasto provisionado.");
  }
  return response.json();
}

export default function ProvisionadoEditor() {
  const [report, setReport] = useState<Report | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void reportRequest({ signal: controller.signal }).then(({ provisionado }) => {
      if (controller.signal.aborted) return;
      setReport(provisionado);
      setReady(true);
    }, (reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "No se pudo consultar el informe.");
    });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await reportRequest({
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monto: Number(data.get("monto")),
          fecha_corte: data.get("fecha_corte"),
          fuente: data.get("fuente"),
        }),
      });
      setReport(result.provisionado);
      setMessage("Informe actualizado en Posición económica.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el informe.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby="provisionado-editor-title">
      <div className={styles.sectionHeader}><h2 id="provisionado-editor-title">Gasto provisionado</h2></div>
      <p className={styles.explanation}>Ingresá el acumulado provincial del último informe. Este importe se publica en Posición económica.</p>
      {ready && (
        <>
          <p className={styles.detail}>{report ? `Publicado: ${pesos.format(report.monto)} · corte ${report.fecha_corte.split("-").reverse().join("/")} · ${report.fuente}` : "Sin dato informado."}</p>
          <form className="analysis-controls" onSubmit={save}>
            <label>
              Monto acumulado en pesos
              <input name="monto" type="number" min="0" step="any" required defaultValue={report?.monto} disabled={saving} />
            </label>
            <label>
              Fecha de corte
              <input name="fecha_corte" type="date" required defaultValue={report?.fecha_corte} disabled={saving} />
            </label>
            <label>
              Fuente del dato
              <input name="fuente" type="text" maxLength={180} required defaultValue={report?.fuente} disabled={saving} />
            </label>
            <button type="submit" className={styles.refresh} disabled={saving}>{saving ? "Guardando…" : "Guardar informe"}</button>
          </form>
        </>
      )}
      {!ready && !error && <p role="status" className={styles.detail}>Consultando el último informe…</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className={styles.errorBox}>{error}</p>}
    </section>
  );
}
