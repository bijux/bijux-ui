FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
ARG VCS_REF
LABEL io.bijux.ui.role="build" \
      org.opencontainers.image.source="https://github.com/bijux/bijux-ui" \
      org.opencontainers.image.revision="${VCS_REF}"
WORKDIR /app
COPY . .
RUN ["node", "tooling/prepare-artifacts.ts"]
RUN ["npm", "ci"]
RUN ["npm", "run", "build"]
FROM build AS production-dependencies
LABEL io.bijux.ui.role="production-dependencies"
RUN ["npm", "prune", "--omit=dev"]

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS runtime
ARG VCS_REF
LABEL io.bijux.ui.role="runtime" \
      org.opencontainers.image.source="https://github.com/bijux/bijux-ui" \
      org.opencontainers.image.revision="${VCS_REF}"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-dependencies /app/package.json /app/package-lock.json ./
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/packages/core/package.json /app/packages/core/LICENSE /app/packages/core/browser-bundles.json ./packages/core/
COPY --from=production-dependencies /app/packages/core/dist ./packages/core/dist
COPY --from=production-dependencies /app/packages/core/styles ./packages/core/styles
COPY --from=production-dependencies /app/packages/cli/package.json /app/packages/cli/LICENSE ./packages/cli/
COPY --from=production-dependencies /app/packages/cli/dist ./packages/cli/dist
USER node
ENTRYPOINT ["node", "/app/packages/cli/dist/index.js"]
