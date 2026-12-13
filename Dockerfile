# ===== 判题调度服务镜像 =====
# 该容器轮询数据库中的待评测提交，并通过 Docker CLI 创建沙箱容器执行评测。
# 因此需要挂载宿主机的 /var/run/docker.sock，且沙箱镜像（Dockerfile.judge 构建的 hicodi-judge）
# 需预先在宿主机上构建好。
FROM node:24-alpine
# docker-cli 用于创建沙箱容器；tzdata 让 TZ 环境变量生效
RUN apk add --no-cache docker-cli tzdata
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# 固定 pnpm 主版本，避免 corepack 在无 packageManager 字段时行为不一致
RUN npm install -g pnpm@12 && pnpm install --frozen-lockfile
COPY . .
RUN mkdir -p /app/work
ENV NODE_ENV=production
# 直接调用本地 tsx 运行 TypeScript 源码，避免运行镜像依赖 pnpm/corepack
CMD ["node", "node_modules/tsx/dist/cli.mjs", "src/index.ts"]
