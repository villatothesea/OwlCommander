FROM rust:1.98-slim AS builder
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY app/crates/owl-relayd ./app/crates/owl-relayd
RUN cargo build --release -p owl-relayd

FROM debian:bookworm-slim
RUN useradd -r -s /usr/sbin/nologin owlrelay
COPY --from=builder /src/target/release/owl-relayd /usr/local/bin/owl-relayd
USER owlrelay
EXPOSE 19430/tcp 19429/udp
ENV OWL_RELAY_LISTEN=0.0.0.0:19430
ENV OWL_RELAY_UDP_STUN=0.0.0.0:19429
ENTRYPOINT ["/usr/local/bin/owl-relayd"]
