FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --workspace server --include-workspace-root=false --omit=dev --no-audit --no-fund
COPY server server
COPY web/build web/build
ENV NODE_ENV=production
USER node
WORKDIR /app/server
CMD ["node", "--import", "tsx", "src/main.ts"]
