# Single-service image for hosting (Render, Railway, Fly): the API also serves the built web app.
# Local development uses docker-compose.yml instead (two API copies behind nginx).
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-alpine AS api
WORKDIR /api
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/tsconfig.json ./
COPY api/src ./src
RUN npx tsc -p tsconfig.json && cp -r src/db/migrations dist/db/migrations

FROM node:22-alpine
ENV NODE_ENV=production WEB_DIST=/app/web
WORKDIR /app
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=api /api/dist ./dist
COPY --from=web /web/dist ./web
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
