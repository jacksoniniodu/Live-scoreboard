FROM golang:1.25-alpine AS build
WORKDIR /src
COPY server/go.* ./
RUN go mod download
COPY server/ .
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /courtside .

FROM alpine:3.23
RUN addgroup -S court && adduser -S -G court court && mkdir -p /data && chown court:court /data
COPY --from=build /courtside /usr/local/bin/courtside
ENV PORT=8080 DATA_DIR=/data
EXPOSE 8080
USER court
ENTRYPOINT ["/usr/local/bin/courtside"]
