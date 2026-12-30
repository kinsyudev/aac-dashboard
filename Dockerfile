# syntax=docker/dockerfile:1
# Builds the AAC Dashboard Website for Railway.
#
# The build stage installs only what @acme/tanstack-start needs and builds it.
# The final image holds just Node and the Nitro output (about 20 MB), which
# already carries every server dependency, so it exports, pushes and starts
# much faster than an image with the whole workspace and node_modules.

ARG NODE_VERSION=22.21.0

FROM node:${NODE_VERSION}-slim AS build
ENV CI=1 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN npm install -g pnpm@11.9.0 --no-fund --no-audit --loglevel=error
WORKDIR /app
COPY . .
# The pnpm store and pnpm's cache live in Railway cache mounts, so packages are
# downloaded once, and the lockfile's supply-chain check is skipped while the
# lockfile is unchanged. Railway needs each id to start with s/<service id>.
RUN --mount=type=cache,id=s/45fb96e3-88f6-455c-90b3-a8c8ee6e1dab-/pnpm/store,target=/pnpm/store \
    --mount=type=cache,id=s/45fb96e3-88f6-455c-90b3-a8c8ee6e1dab-/root/.cache/pnpm,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile --ignore-scripts --prefer-offline \
      --store-dir /pnpm/store --filter "@acme/tanstack-start..."
ENV NODE_ENV=production
RUN pnpm -F @acme/tanstack-start build

FROM node:${NODE_VERSION}-slim
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=build /app/apps/tanstack-start/.output ./apps/tanstack-start/.output
EXPOSE 8080
CMD ["node", "apps/tanstack-start/.output/server/index.mjs"]
