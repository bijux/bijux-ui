FROM python:3.11-slim@sha256:460ebf263e489b10d56154d7e3f4380623a3dbbb28c1c71d49a0a9766864801d

ARG VCS_REF
LABEL org.opencontainers.image.source="https://github.com/bijux/bijux-ui" \
      org.opencontainers.image.revision="${VCS_REF}"
COPY shared/bijux-docs/security/runtime/requirements.lock /tmp/bijux-docs-requirements.lock
RUN python -m pip install --no-cache-dir --require-hashes -r /tmp/bijux-docs-requirements.lock
COPY shared/bijux-docs /opt/bijux-ui/mkdocs

ENV PYTHONDONTWRITEBYTECODE=1
WORKDIR /workspace
USER 65532:65532
ENTRYPOINT ["python", "-m", "mkdocs"]
