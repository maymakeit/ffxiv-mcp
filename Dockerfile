# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production TRANSPORT=http PORT=8000
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
# Coolify passes the commit as a build arg ("Include Source Commit in Build"); /healthz reports it.
ARG SOURCE_COMMIT=""
ENV SOURCE_COMMIT=$SOURCE_COMMIT
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=10s --retries=3 CMD wget -qO- http://127.0.0.1:8000/healthz || exit 1
CMD ["node", "dist/index.js"]
