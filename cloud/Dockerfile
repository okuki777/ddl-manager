FROM node:24-bookworm-slim

ENV NODE_ENV=production
ENV DDL_CLOUD_HOST=0.0.0.0
ENV DDL_CLOUD_PORT=8787
ENV DDL_CLOUD_DB=/data/cloud.db

WORKDIR /app

# 这个服务没有第三方依赖，使用 Node 24 内置的 node:sqlite。
COPY package.json ./
COPY src ./src
COPY admin ./admin

EXPOSE 8787
VOLUME ["/data"]

CMD ["node", "src/server.mjs"]
