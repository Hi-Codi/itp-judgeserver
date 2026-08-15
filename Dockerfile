# ===== 判题调度服务镜像 =====
# 该容器轮询数据库中的待评测提交，并通过 Docker CLI 创建沙箱容器执行评测。
# 因此需要挂载宿主机的 /var/run/docker.sock，且沙箱镜像（Dockerfile.judge 构建的 hicodi-judge）
# 需预先在宿主机上构建好。
FROM node:20-alpine
RUN apk add --no-cache docker-cli
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
CMD ["pnpm", "start"]
