#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# -ne 1 || "$1" != s3://* ]]; then
  echo "Uso: bash ops/infraestructura/respaldo-copa-s3.sh s3://bucket/prefijo" >&2
  exit 2
fi
: "${PGDATABASE:?Configurá la base Copa mediante las variables habituales de PostgreSQL}"

destination=${1#s3://}
bucket=${destination%%/*}
prefix=
if [[ "$destination" == */* ]]; then
  prefix=${destination#*/}
  prefix=${prefix%/}
fi
if [[ -z "$bucket" ]]; then
  echo "Indicá un bucket S3." >&2
  exit 2
fi

owner=${COPA_BACKUP_BUCKET_OWNER:-$(aws sts get-caller-identity --query Account --output text)}
aws s3api head-bucket --bucket "$bucket" --expected-bucket-owner "$owner"

tables=$(psql -XAt -v ON_ERROR_STOP=1 -c "
  SELECT format('%I.%I', schemaname, tablename)
  FROM pg_catalog.pg_tables
  WHERE schemaname = 'public' AND left(tablename, 5) = 'copa_'
  ORDER BY tablename
")
if [[ -z "$tables" ]]; then
  echo "La base seleccionada no contiene tablas públicas de Copa." >&2
  exit 1
fi
table_args=()
while IFS= read -r table; do
  table_args+=("--table=$table")
done <<< "$tables"

backup_dir=$(mktemp -d "${TMPDIR:-/tmp}/copa-respaldo.XXXXXX")
trap 'rm -r -- "$backup_dir"' EXIT
dump="$backup_dir/copa.dump"
pg_dump --format=custom --no-owner --no-privileges --strict-names "${table_args[@]}" --file="$dump"
pg_restore --list "$dump" > "$backup_dir/catalogo.txt"

checksum=$(openssl dgst -sha256 -binary "$dump" | openssl base64 -A)
size=$(wc -c < "$dump" | tr -d '[:space:]')
key="${prefix:+$prefix/}copa-$(date -u +%Y%m%dT%H%M%SZ)-${backup_dir##*.}.dump"
aws s3api put-object --bucket "$bucket" --key "$key" --body "$dump" \
  --expected-bucket-owner "$owner" --checksum-sha256 "$checksum" --if-none-match '*' >/dev/null

metadata=$(aws s3api head-object --bucket "$bucket" --key "$key" \
  --expected-bucket-owner "$owner" --checksum-mode ENABLED --query '[ContentLength, ChecksumSHA256]' --output text)
read -r remote_size remote_checksum <<< "$metadata"
if [[ "$size" != "$remote_size" || "$checksum" != "$remote_checksum" ]]; then
  echo "El objeto se cargó y su tamaño o checksum no coincide. Revisá s3://$bucket/$key." >&2
  exit 1
fi
echo "Respaldo verificado: s3://$bucket/$key ($size bytes)."
