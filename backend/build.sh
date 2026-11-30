#!/usr/bin/env bash
set -o errexit

pip install -r requirements.txt
python manage.py collectstatic --no-input
python manage.py migrate

# Cargar datos solo si la DB está vacía (primer deploy)
WATCH_COUNT=$(python manage.py shell -c "from catalog.models import Watch; print(Watch.objects.count())" 2>/dev/null || echo "0")
if [ "$WATCH_COUNT" = "0" ]; then
  echo "Base de datos vacía — cargando catálogo..."
  python manage.py shell < scripts/seed_data.py
  python manage.py shell < scripts/seed_more_watches.py
  python manage.py shell < scripts/seed_java_catalog.py
  echo "Catálogo cargado."
fi
