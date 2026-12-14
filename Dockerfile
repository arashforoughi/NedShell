# Stage 1: Build React + xterm.js + noVNC + Guacamole UI
ARG REGISTRY=docker.devneeds.ir/
FROM --platform=$BUILDPLATFORM ${REGISTRY}node:22-alpine AS ui-builder
WORKDIR /app/web
ARG NPM_REGISTRY=https://mirror-npm.runflare.com
COPY web/package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    if [ -n "$NPM_REGISTRY" ]; then npm config set registry "$NPM_REGISTRY"; fi && \
    npm ci --prefer-offline --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Build static Go binary with embedded UI
FROM --platform=$BUILDPLATFORM ${REGISTRY}golang:1.26-alpine AS go-builder
WORKDIR /app
ARG TARGETOS=linux
ARG TARGETARCH
ARG GOPROXY=https://mirror-go.runflare.com,https://goproxy.cn,direct
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=ui-builder /app/web/dist ./cmd/server/dist
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -ldflags="-s -w" -o /nedshell ./cmd/server

# Stage 3: Minimal runtime image with guacd (RDP proxy)
FROM ${REGISTRY}alpine:3.21
ARG APK_MIRROR=https://mirror.arvancloud.ir/alpine
RUN if [ -n "$APK_MIRROR" ]; then \
      sed -i -E "s#https?://dl-cdn.alpinelinux.org/alpine#${APK_MIRROR%/}#g" /etc/apk/repositories; \
    fi && \
    apk add --no-cache ca-certificates tzdata guacamole-server guacamole-server-rdp
WORKDIR /data
COPY --from=go-builder /nedshell /usr/local/bin/nedshell
RUN printf '#!/bin/sh\nset -e\nif command -v guacd >/dev/null 2>&1; then\n  guacd -b 127.0.0.1 -l 4822 &\nfi\nexec nedshell "$@"\n' > /usr/local/bin/nedshell-entrypoint.sh && \
    chmod +x /usr/local/bin/nedshell-entrypoint.sh
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/usr/local/bin/nedshell-entrypoint.sh", "--data-dir", "/data", "--listen", ":8080"]
