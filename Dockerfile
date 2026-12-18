FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
COPY scripts/build.mjs scripts/build.mjs
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --chown=node:node db/ db/
RUN mkdir -p /app/.fairslot-state \
 && touch /app/.fairslot-state/.volume \
 && chown -R node:node /app/.fairslot-state
USER node
EXPOSE 4178
CMD ["node", "dist/server.mjs"]
