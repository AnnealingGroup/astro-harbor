FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.org/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MPLCONFIGDIR=/tmp/mpl

RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates coreutils curl jq procps \
    && rm -rf /var/lib/apt/lists/*

COPY tasks/gaia-toi-vetting-v1/environment/requirements-sandbox.txt /tmp/requirements-sandbox.txt
RUN pip install --no-cache-dir --index-url ${PIP_INDEX_URL} -r /tmp/requirements-sandbox.txt \
    && rm -f /tmp/requirements-sandbox.txt

RUN mkdir -p /workspace /workspace/submission /data /logs/verifier /tmp/mpl \
    && chmod 1777 /tmp /tmp/mpl \
    && chmod 777 /workspace /workspace/submission /logs/verifier
