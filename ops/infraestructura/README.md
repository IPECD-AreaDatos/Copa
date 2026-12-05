# Respaldo y sincronización de Copa

## Copia en S3

Ejecutar desde un entorno con acceso autorizado a PostgreSQL y al bucket de
respaldo. El script usa la configuración habitual de libpq y de AWS CLI.

```sh
bash ops/infraestructura/respaldo-copa-s3.sh s3://BUCKET/PREFIJO
```

Configurar `COPA_BACKUP_BUCKET_OWNER` cuando el bucket pertenezca a una cuenta
distinta de la que ejecuta la copia. El script respalda las tablas públicas
`copa_*`, verifica el catálogo del archivo y confirma tamaño y SHA-256 del
objeto en S3. El respaldo conserva el cifrado configurado en el bucket.

## Sincronización horaria

Ejecutar en el servidor que aloja Copa. La comprobación lee el estado de
systemd y, cuando está disponible, el seguimiento de chrony.

```sh
bash ops/infraestructura/verificar-ntp.sh
```

## Cruce parcelario

Emergencia Agrícola identifica parcelas por adrema. Con el padrón y la capa
vectorial autorizada, el cruce local conserva la clave y la geometría parcelaria.
La salida informa coincidencias, duplicados, geometrías inválidas y adremas
ausentes sin incorporar datos de productores.

```sh
python3 ops/infraestructura/cruzar-parcelas.py adremas.csv catastro.geojson parcelas-cruzadas.geojson
```

El [visor SAEPGa de IDECorr](https://ide.corrientes.gob.ar/inta/) permite
consultar por adrema. El cruce masivo usa una capa vectorial exportada por la
fuente, con el campo de adrema y geometrías en WGS 84.
