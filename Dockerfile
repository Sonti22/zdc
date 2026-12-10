FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci

FROM dependencies AS build
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build

FROM build AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

FROM dependencies AS production-dependencies
RUN rm -rf node_modules && npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts --offline --no-audit --no-fund

FROM node:24-alpine AS runtime
ENV NODE_ENV=production PORT=3917
WORKDIR /app
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3917
CMD ["node", "dist/main.js"]

FROM runtime AS test
COPY --chown=node:node tests ./tests
COPY --chown=node:node scripts ./scripts
CMD ["node", "--test", "tests/wallet.integration.test.mjs"]
