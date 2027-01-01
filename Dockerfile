# syntax=docker/dockerfile:1
# 官方 MCP Registry / Glama 用的 stdio 镜像：Node 24（WF27-11 退出 Node 22 后的最低运行时）构建 CLI，Python 读取微信库。
# 只提供本地 MCP 服务；不写入镜像任何微信数据、密钥或 wxid。
FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 先装 Node 依赖，利用层缓存
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build \
    && python3 -m pip install --no-cache-dir --break-system-packages \
       sqlcipher3-binary zstandard pycryptodome numpy cryptography html2text \
    && python3 -c "import sqlcipher3, zstandard, cryptography, html2text, numpy, Crypto"

ENTRYPOINT ["node", "mcp-entry.mjs"]
