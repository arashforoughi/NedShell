# Stage 1: Build React + xterm.js UI
ARG REGISTRY=docker.devneeds.ir/
FROM ${REGISTRY}node:22-alpine AS ui-builder
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Stage 2: Build static Go binary with embedded UI
FROM ${REGISTRY}golang:1.26-alpine AS go-builder
WORKDIR /app
ARG GOPROXY=https://mirror-go.runflare.com,https://goproxy.cn,direct
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=ui-builder /app/web/dist ./cmd/server/dist
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /nedshell ./cmd/server

# Stage 3: Minimal runtime image
FROM ${REGISTRY}alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /data
COPY --from=go-builder /nedshell /usr/local/bin/nedshell
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["nedshell", "--data-dir", "/data", "--listen", ":8080"]