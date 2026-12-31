# syntax=docker/dockerfile:1
#
# Build:  docker build -t tastytrade-allocation-bot .
# Run:    docker run --rm --env-file .env tastytrade-allocation-bot
# Plan:   docker run --rm --env-file .env \
#           -e STRATEGY=/strategy/strategy.json \
#           -v "$PWD/strategies/strategy.json:/strategy/strategy.json:ro" \
#           tastytrade-allocation-bot

FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY vite.config.js ./
COPY src ./src
RUN npm run build


FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    STRATEGY=/app/strategy.example.json \
    ALLOCATION_LOG_FILE=/app/logs/allocation.log

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY strategy.example.json ./

RUN mkdir -p /app/logs && chown -R node:node /app

USER node

ENTRYPOINT ["node", "dist/index.js"]
CMD ["--forever", "--interval", "1"]
