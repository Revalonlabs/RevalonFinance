# Multi-stage production build (distroless, non-root)
FROM golang:1.23-alpine AS builder
RUN apk add --no-cache git ca-certificates
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /api  ./cmd/api
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /recn ./cmd/reconciler
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /keep ./cmd/keeper

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=builder /api  /api
COPY --from=builder /recn /reconciler
COPY --from=builder /keep /keeper
COPY --from=builder /app/migrations /app/migrations
WORKDIR /app
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/api"]
