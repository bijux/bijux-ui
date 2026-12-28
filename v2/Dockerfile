FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
WORKDIR /app
COPY . .
RUN ["node", "tooling/prepare-artifacts.ts"]
RUN ["npm", "ci"]
RUN ["npm", "run", "build"]
RUN ["npm", "prune", "--omit=dev"]

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS runtime
ARG VCS_REF
LABEL org.opencontainers.image.source="https://github.com/bijux/bijux-ui" \
      org.opencontainers.image.revision="${VCS_REF}"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/package.json /app/packages/core/LICENSE /app/packages/core/browser-bundles.json ./packages/core/
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/styles ./packages/core/styles
COPY --from=build /app/packages/cli/package.json /app/packages/cli/LICENSE ./packages/cli/
COPY --from=build /app/packages/cli/dist ./packages/cli/dist
USER node
ENTRYPOINT ["node", "/app/packages/cli/dist/index.js"]
