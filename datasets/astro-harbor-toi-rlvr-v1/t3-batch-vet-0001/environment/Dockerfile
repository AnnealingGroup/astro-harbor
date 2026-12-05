FROM astro-harbor-base:v1

COPY --chmod=0555 data/ /data/public/
RUN find /data/public -type f -exec chmod 0444 {} +

WORKDIR /workspace
