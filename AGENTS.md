# Forgery

Run `pnpm install --frozen-lockfile --ignore-scripts`, then `pnpm gate`. Use `pnpm format` for source files.
`docker build -t forgery:test .` and `bash scripts/smoke.sh forgery:test` check the container.

The v1 API accepts private object keys and a bounded layout. Keep application data, templates and credentials outside this repository. Add a request test for each new rendering operation. A release runs the Check and release workflow manually on main after the version changes.
