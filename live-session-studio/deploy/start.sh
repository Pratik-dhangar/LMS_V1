#!/bin/sh
set -eu
cd /app/server
# Free Render has no pre-deploy command or shell. Fail startup on migration errors.
python migrate.py
# Room registries and write-behind state are process-local: exactly one worker.
exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-10000}" --workers 1 --timeout-graceful-shutdown 60
