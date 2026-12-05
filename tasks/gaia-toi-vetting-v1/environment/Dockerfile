FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.org/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY requirements-sandbox.txt /tmp/requirements-sandbox.txt
RUN pip install --no-cache-dir --index-url ${PIP_INDEX_URL} -r /tmp/requirements-sandbox.txt && rm -f /tmp/requirements-sandbox.txt

RUN mkdir -p /workspace /data/public /data/blind_inputs /tmp/out && chmod 777 /tmp/out
WORKDIR /workspace
USER 65534:65534
