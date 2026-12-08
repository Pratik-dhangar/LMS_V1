FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/server/package.json apps/server/package.json
COPY packages/protocol/package.json packages/protocol/package.json
RUN npm ci
COPY packages/protocol packages/protocol
COPY apps/web apps/web
# Empty VITE_API_URL uses same-origin HTTPS/WSS; no domain baked into the bundle.
ENV VITE_API_URL=""
RUN npm run build --workspace=@live-session-studio/web

FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    WEB_DIST_DIR=/app/web-dist
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 studio
WORKDIR /app/server
COPY apps/server/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=studio:studio apps/server/ ./
COPY --from=web /build/apps/web/dist /app/web-dist
COPY deploy/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh \
    && chown studio:studio /app/server
USER studio
EXPOSE 10000
CMD ["/app/start.sh"]
