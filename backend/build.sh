#!/usr/bin/env bash
set -o errexit

pip install -r requirements.txt
python manage.py collectstatic --no-input
python manage.py migrate

echo "=== Cargando catálogo ==="
python manage.py shell -c "
import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
from catalog.models import Watch
count = Watch.objects.count()
print(f'Relojes actuales: {count}')
if count == 0:
    print('DB vacía, cargando seeds...')
    exec(open('scripts/seed_data.py').read())
    exec(open('scripts/seed_more_watches.py').read())
    exec(open('scripts/seed_java_catalog.py').read())
    print(f'Carga completada: {Watch.objects.count()} relojes')
else:
    print('Seeds ya cargados, skip.')
"
echo "=== Build completado ==="
