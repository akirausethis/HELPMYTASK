FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/worker/package.json ./apps/worker/
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
COPY packages/storage/package.json ./packages/storage/
COPY packages/ai/package.json ./packages/ai/

RUN npm ci --workspace=@helpmytask/worker --include-workspace-root

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker

RUN groupadd --system --gid 1001 worker && useradd --system --uid 1001 --gid worker worker
USER worker

EXPOSE 4001
ENV WORKER_PORT=4001
CMD ["npm", "--workspace=@helpmytask/worker", "run", "start"]
