FROM python:3.11-slim@sha256:460ebf263e489b10d56154d7e3f4380623a3dbbb28c1c71d49a0a9766864801d

ARG VCS_REF
ARG RUNTIME_PROFILE_SHA
LABEL org.opencontainers.image.source="https://github.com/bijux/bijux-ui" \
      org.opencontainers.image.revision="${VCS_REF}" \
      io.bijux.ui.line="mkdocs" \
      io.bijux.ui.interface="bijux-ui/mkdocs-image@1" \
      io.bijux.ui.runtime-profile.sha256="${RUNTIME_PROFILE_SHA}"
COPY shared/bijux-docs/security/runtime/requirements.lock /tmp/bijux-docs-requirements.lock
RUN python -m pip install --no-cache-dir --require-hashes --only-binary=:all: -r /tmp/bijux-docs-requirements.lock
COPY shared/bijux-docs /opt/bijux-ui/mkdocs
COPY tooling/build_consumer.py /opt/bijux-ui/build_consumer.py
COPY LICENSE /opt/bijux-ui/LICENSE
COPY distribution/runtime-profile.json /opt/bijux-ui/profile.json
RUN python -c 'import json,re,sys; revision=sys.argv[1]; assert not revision or re.fullmatch("[a-f0-9]{40}",revision); open("/opt/bijux-ui/source.json","w").write(json.dumps({"repository":"https://github.com/bijux/bijux-ui","revision":revision or None}))' "${VCS_REF}"

ENV PYTHONDONTWRITEBYTECODE=1
WORKDIR /workspace
USER 65532:65532
ENTRYPOINT ["python", "-m", "mkdocs"]
