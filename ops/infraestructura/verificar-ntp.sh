#!/usr/bin/env bash
set -euo pipefail

if command -v timedatectl >/dev/null; then
  synchronized=$(timedatectl show -p NTPSynchronized --value 2>/dev/null || true)
  if [[ "$synchronized" == yes ]]; then
    echo "Sincronización NTP activa según systemd."
    exit 0
  fi
fi

if command -v chronyc >/dev/null; then
  tracking=$(LC_ALL=C chronyc tracking 2>/dev/null || true)
  if grep -Eq '^Leap status[[:space:]]*:[[:space:]]*Normal[[:space:]]*$' <<< "$tracking"; then
    echo "Sincronización NTP activa según chrony."
    exit 0
  fi
fi

echo "El servidor no confirmó sincronización NTP." >&2
exit 1
