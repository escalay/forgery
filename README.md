# Forgery

A self-hosted HTTP service for processing images and rendering PDF layouts from private S3 objects.

## Run

Use one private bucket or prefix per application and environment. Supply a random `FORGERY_TOKEN` of at least 32 characters and
`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` through your deployment's secret manager.
`S3_REGION` defaults to `auto` for R2. Set `OBJECT_PREFIX` to the same value as the application.

```sh
docker run --read-only --memory=1g -p 127.0.0.1:8080:8080 \
  -e FORGERY_TOKEN -e S3_ENDPOINT -e S3_BUCKET -e S3_REGION -e OBJECT_PREFIX \
  -e S3_ACCESS_KEY_ID -e S3_SECRET_ACCESS_KEY ghcr.io/escalay/forgery:v0.1.0
```

The published image targets Linux amd64. Build locally with `docker build -t forgery:local .` for other architectures.
Keep the port private. Use HTTPS between hosts. Only the server should hold the bearer token. Anyone with that token
can request processing within the configured prefix. Check readiness separately from the public process probe at `GET /api/health`.

## Render

Send JSON with `Authorization: Bearer <token>` and `Content-Type: application/json`. Upload a JPEG, PNG or WebP to
`incoming/<id>` first. Use a fresh ID for each upload.

```json
{"key":"incoming/reference","width":1200,"height":1200,"quality":85}
```

`POST /v1/images` returns the JPEG's private key, SHA-256, byte count and palette. Send a layout to `POST /v1/documents` to
get the PDF's private key, SHA-256 and byte count. Coordinates are points from the top left. Image elements take a JPEG
key returned by the first endpoint. Text uses Noto Sans Latin. The [layout schema](src/documents.ts) lists every field.

```json
{"title":"Review","pages":[{"width":720,"height":480,"elements":[
  {"kind":"text","x":32,"y":32,"size":24,"color":"#202020","value":"Direction A"}
]}]}
```

## Limits

Requests can contain up to 1 MiB of JSON. Images can use 8 MiB and 16 million pixels. Each PDF can have up to 64 pages,
64 image placements and 32 MiB of output. Set `CONCURRENCY` from 1 to 8, default 2. Retry 429 with the indicated delay.
Invalid input returns 400, 413, 415 or 422. Missing objects return 404. Storage failures return 502.
The app owns retention of inputs and content-addressed outputs. Use a lifecycle policy for abandoned uploads.

## Development

Run `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm gate`. The tests use in-memory storage and real codecs.
