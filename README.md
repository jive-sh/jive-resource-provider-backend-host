# jive-resource-provider-backend-host

The Jive resource provider for backend hosts. It defines what every backend host looks like to Jive: its resource
types (the servers an organization's code runs on, and the deployments that bind a job's code to them), the fields each
one takes and returns, the permissions a grant can give on it, and the functions a connector exposes for it. A
connector for a real system, such as `jive-connector-convex` or `jive-connector-cloudflare`, implements it, so an
organization's deploys reach every backend host the same way, and the Jive app shows the same names for these
resources on every backend host connector's page.

This package extends [`jive-abstract-resource-provider`](https://www.npmjs.com/package/jive-abstract-resource-provider),
which provides `defineResourceProvider`, `defineResourceType`, `segmentedId`, and the `jive-resource-provider` CLI.
Signing in, the gate that checks every call, and `defineConnector` belong to
[`jive-abstract-connector`](https://github.com/jive-sh/jive-abstract-connector).

## Resource types

| Type | Label | Module | Is | Permissions |
| --- | --- | --- | --- | --- |
| `server` | Servers | `servers` | A server an organization's code runs on, managed by the host or self-hosted | `deploy` (get), `administer` (create, list, update, remove) |
| `deployment` | Deployments | `deployments` | A named deployment binding one job's code and storage to an account on the host | `read` (`usage`), `deploy` (get), `administer` (create, list, update, remove) |

The package exports two providers of kind `backend-host`. `backendHost` has servers only. `backendHostWithDeployments`
has servers and deployments, for a host whose code runs as named deployments. A managed server is the host's, in its own
account; a self-hosted one is a person's, reached at their address with the admin key their connection holds. Only the
connector holds either, and a job gets at most one short-lived deploy key for one server. A server's id is its
organization's name.

A workflow declares a named `server` or `deployment` and the permissions it needs. Its organization binds the
name to an instance on its own backend host connector. A CI job needs its own deploy grant to obtain a credential.

### Deployment usage

`deployments.usage` reads a deployment's compute and database usage over a UTC time window (`since` inclusive to `until`
exclusive, as ISO-8601 UTC timestamp strings) with optional breakdown flags (`byHour`, `byStatement`, `byPath`). It
requires only `read` permission on the deployment and never issues deploy credentials.

- `{ status: "found", window, requests, errors, databaseRowsRead, databaseRowsWritten, hourly?, statements?, paths? }`:
  totals for the window, plus any requested breakdowns (`hourly`, `statements`, `paths`).
- `{ status: "missing" }`: the deployment does not exist.
- `{ status: "unavailable", reason }`: the host connection lacks the analytics permission or dataset needed for the query.
- `{ status: "refused", reason }`: the caller lacks `read` permission or the request was refused.

The definition is in `src/internal/public/backend-host.ts`.

## Implementing it

A connector lists one of these providers with every other provider its account offers, under one sign-in:

```ts
import { defineConnector } from "jive-abstract-connector";
import { backendHost } from "jive-resource-provider-backend-host";

export const connector = defineConnector({ providers: [backendHost], system });
```

Its component then exposes `BackendHostComponentApi` (or `BackendHostDeploymentComponentApi` for
`backendHostWithDeployments`), and the connector's build fails when the component's functions differ from it.

## Developing

```sh
bun install
bun run jive:cicd:build:plan
bun run jive:cicd:build
bun run jive:cicd:audit
bun run validate
```
