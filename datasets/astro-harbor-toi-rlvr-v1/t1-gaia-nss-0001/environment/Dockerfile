FROM astro-harbor-base:v1

COPY --chmod=0555 data/ /data/target/
RUN find /data/target -type f -exec chmod 0444 {} +

WORKDIR /workspace
