# BoswellOS MCP server. Build from the repo root:
#   docker build -f apps/mcp/Dockerfile -t boswellos/mcp .
FROM node:26-slim AS base
RUN npm install -g pnpm@12.21.0 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/mcp/package.json ./apps/mcp/package.json

FROM base AS builder
RUN pnpm install --frozen-lockfile --filter @boswellos/mcp
COPY apps/mcp ./apps/mcp
RUN pnpm --filter @boswellos/mcp build && pnpm --filter @boswellos/mcp test

FROM base AS installer
RUN pnpm install --frozen-lockfile --prod --filter @boswellos/mcp
COPY --from=builder /app/apps/mcp/dist ./apps/mcp/dist

FROM node:26-slim
LABEL org.opencontainers.image.source="https://github.com/boswellos/boswellos"
COPY --from=installer --chown=node:node /app /app
WORKDIR /app/apps/mcp
ENV NODE_ENV=production PORT=3100
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
