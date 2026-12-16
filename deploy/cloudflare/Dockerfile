# CleoCode server image. The build context is the repo root.
FROM oven/bun:1.4.2 AS build
WORKDIR /app
COPY . .
# `bun install` generates the Prisma client, which only needs the variable to exist.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN bun install --frozen-lockfile
RUN bun build packages/server/src/index.ts --target bun --outdir /out

FROM oven/bun:1.4.2-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out ./
USER bun
EXPOSE 3000
CMD ["bun", "index.js"]
