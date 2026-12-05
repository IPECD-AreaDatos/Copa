# Referencia de la API - Tablero COPA

El servidor backend del proyecto es una API REST construida con **Node.js** y **Express** que por defecto escucha en el puerto `4000` (`http://localhost:4000/api`).

---

## 1. Seguridad y Autenticación

### Middleware: `authMiddleware`
La mayoría de los endpoints analíticos requieren la cookie de sesión central
de IMI. La API verifica el acceso a Copa en cada petición mediante el servicio
de identidad.

```http
Cookie: imi_sso=<sesión>
```

- Si falta la sesión, retorna `403 Forbidden`.
- Si la sesión venció o no tiene acceso a Copa, retorna `401` o `403` según el caso.

---

## 2. Endpoints Públicos

### Health Check
*   **Ruta**: `GET /api/health`
*   **Descripción**: Verifica el estado de salud del servicio y de la conexión a la base de datos.
*   **Respuesta**:
    ```json
    {
      "status": "ok",
      "service": "IPECD Copa API",
      "db": "connected",
      "timestamp": "2026-06-09T23:20:00.000Z"
    }
    ```

### Datos de Inicio (Home Dashboard)
*   **Ruta**: `GET /api/dashboard/home`
*   **Descripción**: Devuelve información agregada y gráficos consolidados históricos. Requiere sesión central; los perfiles ministeriales pueden ver los indicadores provinciales agregados de Inicio.
*   **IPC cuando falta el oficial**: Calcula dinámicamente la variación interanual a partir de la última publicación REM cargada en `rem_precios_minoristas`. La respuesta identifica el origen mediante `ipc_source`, `ipc_projected` e `ipc_rem_published_at`; si no hay una cadena REM completa, devuelve `ipc_missing: true`.
*   **Respuesta**:
    ```json
    {
      "meta": {
        "default_period_id": "2026-04",
        "available_periods": [
          { "id": "2026-05", "label": "Mayo", "month": 5, "year": 2026 }
        ]
      },
      "data": {
        "2026-04": {
          "kpi": {
            "recaudacion": { "bruta_current": 45120.5, "ipc_missing": false },
            "rop": { "bruta_current": 12500.1 },
            "resumen": { "total_recursos_brutos_var_real": 2.45 },
            "masa_salarial": {
              "current": 18200.3,
              "cobertura_current": 31.58,
              "var_real": -1.2,
              "is_incomplete": false,
              "ipc_missing": false
            },
            "distribucion_municipal": { "current": 5420.2 }
          }
        }
      },
      "global_charts": {
        "labels": ["Ene 26", "Feb 26", "Mar 26", "Abr 26"],
        "total_var_interanual": [120.5, 118.2, 122.1, 115.4],
        "ipc_var_interanual": [115.2, 116.4, 118.0, 112.5]
      }
    }
    ```

---

## 3. Endpoints Privados (Requieren sesión central)

### A. Autenticación de Usuarios
*   **Ruta**: `POST /api/auth/login`
*   **Descripción**: Valida las credenciales en identidad central y establece la cookie de sesión compartida.
*   **Cuerpo (JSON)**:
    ```json
    {
      "username": "admin",
      "password": "mi_password_segura"
    }
    ```
*   **Lógica Destacada**:
    - Verifica que la cuenta tenga acceso activo a Copa y obtiene su rango y alcances vigentes.
    - Registra el ingreso en `public.coparticipacion_registros`.
*   **Respuesta**:
    ```json
    {
      "user": {
        "username": "usuario",
        "name": "Nombre Apellido",
        "role": "admin",
        "rango": "admin",
        "origen": "central"
      }
    }
    ```

---

### B. Análisis de Recursos (RON y ROP)

#### Datos Detallados Mensuales
*   **Ruta**: `GET /api/dashboard/monthly`
*   **Descripción**: Devuelve la información de coparticipación diaria, brechas vs presupuesto y acumulados.
*   **IPC cuando falta el oficial**: Usa el mismo resolvedor dinámico REM que Inicio para todas las variaciones reales. No utiliza porcentajes de inflación hardcodeados.
*   **Respuesta**:
    - Contiene los KPIs del periodo seleccionado (bruto, neto, disponible, variaciones, ratios municipales).
    - Contiene el nodo `charts.daily` con las series diarias del mes actual y del mismo mes del año anterior.
    - Contiene el nodo `charts.copa_vs_salario` con las series acumuladas acumulativas para calcular el día en que se cubre la nómina salarial.

#### Adaptador para el Monitor Anual
*   **Ruta**: `GET /api/ron/annual-monitor`
*   **Descripción**: Actúa como un adaptador dinámico de compatibilidad.
*   **Lógica**: 
    - Carga los datos base desde el archivo privado [`_data_ipce_v1.json`](../apps/api/data/legacy/_data_ipce_v1.json) para mantener los años cerrados e históricos del tablero (2022 a 2024).
    - Para los años de transición y curso (2025 y 2026), calcula dinámicamente desde SQL la masa salarial real (`copa_gastos`), RON y ROP bruto, recalculando las coberturas, deltas nominales y variaciones antes de retornar el JSON unificado.
    - Para los años dinámicos, recalcula la inflación promedio interanual hasta el último mes del período con IPC oficial o, cuando sea necesario, con REM; la respuesta conserva la trazabilidad de la fuente de inflación.

---

### C. Análisis Salarial (Masa Salarial e IPC)

#### Histórico de Masa Salarial
*   **Ruta**: `GET /api/personal/masa-salarial`
*   **Descripción**: Retorna la serie de salarios promedio de agentes, cantidad de empleados, valores de la canasta básica regional (CBT NEA) e IPC.
*   **Lógica de Proyección de IPC**:
    - Si la base de datos no cuenta con IPC oficial para los meses más recientes, el endpoint invoca al servicio [`projections.js`](file:///c:/Users/USER/Desktop/Codigos/Trabajo_IPECD/Copa/apps/api/services/projections.js).
    - El servicio consulta los pronósticos del REM (Relevamiento de Expectativas de Mercado) cargados en `rem_precios_minoristas`, encadena mensualmente la inflación esperada sobre el último IPC real y actualiza dinámicamente las variaciones reales de salario estimadas, marcando el registro con `is_projection: true`.

---

### D. Gastos y Presupuesto

#### Resumen Agrupado
*   **Ruta**: `GET /api/gastos/resumen`
*   **Descripción**: Consulta la vista agregada `v_gastos_agrupados`. Admite filtros mediante query parameters.
*   **Parámetros de Consulta (Opcionales)**:
    - `jurisdiccion` (ej: `MINISTERIO DE EDUCACIÓN`)
    - `partida` (ej: `GASTOS EN PERSONAL`)
    - `fuente` (ej: `10`)
    - `estado` (ej: `ORDENADO`)
*   **Respuesta**: Un array JSON de objetos con montos acumulados filtrados.

#### Todos los Gastos (All-Data)
*   **Ruta**: `GET /api/gastos/all-data`
*   **Descripción**: Retorna el listado completo de gastos mensuales estructurado para el renderizado del buscador interactivo del frontend. Aplica un `parseFloat` en el backend al tipo `NUMERIC` de base de datos para evitar que los valores lleguen al cliente como string.

#### Opciones de Filtros
*   **Ruta**: `GET /api/gastos/filtros`
*   **Descripción**: Devuelve las listas ordenadas de valores únicos de `jurisdicciones`, `partidas`, `fuentes` y `estados` presentes en la base de datos para rellenar los filtros dropdown.

#### Gastos Desagregados
*   **Ruta**: `GET /api/gastos/desagregados`
*   **Fuente**: `copa_gastos_fte`.
*   **Descripción**: Agrupa la base detallada por capítulo (`partid`), cuenta (`sub_partid`), jurisdicción y mes. Devuelve totales, participaciones, cobertura de filas y evolución mensual sin enviar el detalle crudo completo al navegador. También expone una clasificación de rubros compatible con los Excel recibidos, una matriz jurisdicción-rubro, un ranking jurisdicción-cuenta, promedios mensuales y una referencia explícita de conciliación con los cuatro archivos suministrados.
*   **Parámetros opcionales**:
    - `anio` (por defecto `2026`)
    - `mesDesde` y `mesHasta` (por defecto `1` y `6`)
    - `fuente` (por ejemplo `10`; admite una lista separada por comas)
    - `estado` (por defecto `Comprometido`)
    - `jurisdiccion`, `partid` y `subPartid` (códigos; admiten listas separadas por comas)
*   **Campos analíticos adicionales**:
    - `rubros`: Personal; Bienes y servicios (capítulos 200+300); Transferencias; Coparticipación (571 y 587); Seguridad social (533); Bienes de uso; Deuda; Otros (600+800); y Gastos figurativos (900).
    - `jurisdicciones_rubros`: matriz para reproducir `resumen global`, `base` y `por rubro`.
    - `monthly_rubros`: serie mensual por rubro para calcular el promedio observado.
    - `ejecucion_hasta_corte`: serie desde enero cuando el rango de ejecución empieza en un mes posterior.
    - `creditos_vigentes`: montos presupuestarios por jurisdicción, rubro y corte mensual de la selección.
    - `personal_ejecucion`: nómina de la partida 100 desde enero por jurisdicción, mes y estado disponible (`Pagado` u `Ordenado`). Conserva las fuentes y las jurisdicciones del alcance seleccionado. La proyección de Personal mantiene separados esos estados. El corte del resto de los gastos sigue el filtro superior.
    - `jurisdiccion_subpartidas`: ranking por jurisdicción y cuenta, con participación y acumulado para reproducir `BNS Y sERV`.
    - `excel_reference`: valores de referencia de `base`, objetivos manuales de `con proyeccion`, notas de alcance y nombres de los archivos fuente. El contexto 2026 está marcado como inferencia operativa porque no figura en los nombres de archivo.
    - `controles`: diferencias entre el total seleccionado y los agregados por capítulo, rubro y matriz jurisdicción-rubro; deben ser cero salvo redondeos.
*   **Nota de interpretación**: `Comprometido`, `Cred Ori` y `Cred Vig` son estados alternativos y la API exige seleccionar uno. `Comprometido` se suma en el rango de meses; `Cred Ori` y `Cred Vig` se resuelven como el último snapshot disponible dentro del rango para evitar duplicar presupuestos mensuales. Las descripciones de cuentas provienen de un catálogo de referencia construido con los Excel de desglose y los códigos sin correspondencia se conservan visibles. La referencia Excel no se suma al dato vivo: sirve para comparar el corte enero-junio y deja visibles diferencias de universo o de cálculo.

#### Posición económica y variación real

- `GET /api/gastos/desagregados/posicion-economica` y `/filtros` están disponibles con sesión de Copa. Los filtros de los perfiles ministeriales limitan el gasto a sus jurisdicciones autorizadas. Los ingresos informan RON y ROP brutos provinciales.
- `totals` resume todo el período seleccionado y conserva como faltantes las sumas incompletas. `comparison` devuelve los meses comunes y sus subtotales cuando están disponibles ingresos completos y gasto para la misma selección.
- `GET /api/gastos/desagregados/evolucion-real` devuelve la variación interanual de la misma selección de gasto ajustada por IPC nacional, con la procedencia del IPC para cada mes.
- El provisionado muestra el acumulado provincial del último informe. Los administradores pueden consultarlo o cargarlo desde Actualización de datos mediante `GET` y `PUT /api/admin/gasto-provisionado`. El `PUT` requiere sesión de administrador, origen de Copa y un objeto JSON con `monto` en pesos, `fecha_corte` en formato `AAAA-MM-DD` y `fuente` con el nombre del informe. El servicio reemplaza de forma atómica `apps/api/data/gasto-provisionado.local.json` o el archivo indicado por `COPA_PROVISIONADO_FILE`.

Para contrastar las reglas de proyección de gastos distintos de Personal,
ejecutar `node scripts/evaluar-proyeccion-gasto.js 2026` desde `apps/api`.
La prueba usa observaciones históricas en Ordenado, Fuente 10. Compara tres
reglas de referencia y una tendencia log-lineal sobre los mismos rubros y meses,
con el error absoluto ponderado y el tiempo de cálculo.

---

### E. Telemetría y Logs

#### Telemetría Manual de UI
*   **Ruta**: `POST /api/analytics/log`
*   **Descripción**: Permite al cliente Next.js enviar registros de telemetría de eventos de interfaz de usuario.
*   **Cuerpo (JSON)**:
    ```json
    {
      "seccion": "Gasto",
      "accion": "Export Excel",
      "detalle": { "jurisdiccion": "SALUD", "formato": "xlsx" }
    }
    ```
*   **Respuesta**: `{"status": "success"}`

#### Historial de Uso (Auditoría)
*   **Ruta**: `GET /api/admin/usage`
*   **Restricción**: Solo accesible por el usuario administrador (`admin`).
*   **Descripción**: Recupera los últimos 500 registros de auditoría de la tabla `public.coparticipacion_registros` ordenados de forma descendente por fecha y hora, excluyendo las actividades del propio administrador `admin` para centrarse en los usuarios analizados.
