# @restatedev/restate-sdk-tunnel

Serve a Restate SDK deployment over an **outbound** connection to Restate
Cloud's tunnel — no inbound HTTP listener, no public ingress into your
network. A drop-in alternative to binding a listener with `restate.serve(...)`
for deployments running in private networks.

```ts
import * as restate from "@restatedev/restate-sdk";
import { connectTunnel } from "@restatedev/restate-sdk-tunnel";

const greeter = restate.service({
  name: "greeter",
  handlers: { greet: async (_ctx, name: string) => `Hello ${name}!` },
});

const connection = connectTunnel({
  region: "us", // Restate Cloud region (tunnel servers discovered via DNS)
  environmentId: "env_...", // your environment ID (env_ prefix included)
  authToken: process.env.RESTATE_AUTH_TOKEN!, // Cloud API key with the Full role
  signingPublicKey: "publickeyv1_...", // your environment's request-identity key
  tunnelName: "greeter-v1", // the deployment's identity: unique per deployment, shared by its replicas
  services: [greeter],
});

await connection.ready;
console.log(`register me: ${connection.deploymentUrl}`);
```

Once connected, register the deployment against Restate Cloud at
`connection.deploymentUrl` —
`<proxyUrl>/http/in-process/9080/`, e.g.:

```
restate dep register https://tunnel.us.restate.cloud:9080/<unprefixed-env-id>/greeter-v1/http/in-process/9080/
                      └──────────────── connection.proxyUrl ─────────────────┘└── constant ──┘
```

Two things to know about the URL's anatomy:

- **`tunnelName` is the deployment's identity** — the tunnel server keys
  connections by `<environment>/<tunnelName>` and load-balances every
  proxied invocation across the connections registered under that key.
  Give each distinct deployment its own `tunnelName`; let replicas of the
  _same_ deployment share one (that's the HA/load-balancing path).
- **The `/http/in-process/9080/` destination is a constant** — the
  standalone tunnel client is a forwarder that dials this segment on the
  far side; an in-process tunnel terminates in this very process, so the
  destination is never dialed and plays no role. It only needs to be
  stable, because Restate identifies deployments by their full URI.

## Zero config on Kubernetes (restate-operator)

The identity options and `region` fall back to `RESTATE_INPROC_*`
environment variables when not given (option > environment > throw):

| Option             | Environment variable                                          |
| ------------------ | ------------------------------------------------------------- |
| `tunnelName`       | `RESTATE_INPROC_TUNNEL_NAME`                                   |
| `environmentId`    | `RESTATE_INPROC_ENVIRONMENT_ID`                                |
| `region`           | `RESTATE_INPROC_CLOUD_REGION`                                  |
| `signingPublicKey` | `RESTATE_INPROC_SIGNING_PUBLIC_KEY`                            |
| `authToken`        | the file named by `RESTATE_INPROC_AUTH_TOKEN_FILE` (see below) |

For operator log attribution, set `tunnelWorkerId` or
`RESTATE_TUNNEL_WORKER_ID` to a stable worker/pod identifier. When omitted,
the SDK derives a process-stable, hostname-based id. Each h2 tunnel connection
also gets a generated `tunnel-connection-id`; both ids are sent during the
tunnel handshake for diagnostics only.

If your process has asynchronous startup work before it can safely execute
handlers, pass `startupReady` or call `connectTunnel` only after that work has
completed. Without `startupReady`, the tunnel dials immediately. With it, the
tunnel supervisor waits for the promise or callback before it dials any tunnel
server, so the tunnel-server cannot select the pod before the in-process
handler is ready. A stuck startup gate fails fatally after
`startupReadyTimeoutMs` (default 120s), making a broken worker visible instead
of silently absent from the fleet.

The [restate-operator](https://github.com/restatedev/restate-operator)
injects the first four into the pods of a `tunnelMode: in-process`
RestateDeployment — with a per-revision `tunnelName` — and registers the
matching tunnel URL for every revision automatically. There, a complete
configuration is:

```ts
connectTunnel({ services: [greeter] });
```

plus a mounted API-key Secret: credentials are never injected, so mount one
yourself and set `RESTATE_INPROC_AUTH_TOKEN_FILE` to its path. The file is
**re-read on every reconnect**, so a rotated Secret is picked up without a
restart (a transient read failure during rotation is treated as a retryable
connection failure, not a crash). Mount the Secret as a whole volume rather
than via `subPath` — Kubernetes does not update `subPath` mounts in place, so
a rotated token would never reach the file.

### Kubernetes shutdown and eviction

Client-side graceful shutdown is on by default. On `SIGTERM`,
`connectTunnel` calls `shutdown()`: each established tunnel session sends an
HTTP/2 GOAWAY immediately so Restate Cloud stops opening new streams on that
connection, any raced streams are refused with
`x-restate-tunnel-draining: true`, in-flight invocations are allowed to finish
for `drainGraceMs` (default 120s), then the session is closed gracefully. If
the grace expires first, the session/socket is force-closed. Once the
registered tunnels in the process finish draining, the default signal handler
calls `process.exit(0)`.

If a process creates multiple tunnels with default signal handling, one shared
process-level signal handler drains all tunnels registered for that signal
before exiting. Embedded applications that need to coordinate other shutdown
work should pass `gracefulShutdown: false`, handle signals themselves, call
`shutdown()` on every tunnel, and exit only after their own cleanup is complete.

Set the pod's `terminationGracePeriodSeconds` to at least
`ceil(drainGraceMs / 1000)` plus the longest handler drain slack you are
prepared to allow. Kubernetes sends `SIGTERM` first and sends `SIGKILL` when
the pod grace period expires; a too-short pod grace period will cut off the
SDK's drain.

On managed Kubernetes platforms, also account for the effective grace window
the platform grants for the specific eviction event. The SDK can only drain for
the smaller of `drainGraceMs`, the pod's `terminationGracePeriodSeconds`, and
the grace the platform actually grants. Some providers document event-specific
limits; for example,
[GKE Autopilot documents bounded grace for GKE-initiated evictions](https://cloud.google.com/kubernetes-engine/docs/how-to/extended-duration-pods#about_gke-initiated_pod_eviction).
Validate this path in your deployment environment by confirming `SIGTERM`
reaches Node and the process remains alive long enough to complete the drain.

Run the Node process as the container's main process with an exec-form
`ENTRYPOINT`/`CMD`, or use a small init wrapper such as `tini`/`dumb-init` if
your image starts through a shell or spawns child processes. The SDK installs
the `SIGTERM` handler, but wrappers still need to forward signals to Node.

## How it works

`connectTunnel` is the in-process analog of Restate Cloud's standalone
[tunnel client](https://github.com/restatedev/restate-cloud-tunnel-client):

1. **Dial out** to the tunnel servers (region-based DNS discovery, or
   explicit `tunnelServers`) — **one connection per resolved server**, like
   the standalone client: SRV discovery expands every target to all of its
   addresses, the set is re-resolved periodically, and connections are
   started/torn down as servers appear/vanish. TLS with **ALPN `h2`** —
   the same offer the standalone Rust client makes; the negotiation must
   succeed (see the server-version note below).
2. **Role-flip:** Restate Cloud drives HTTP/2 as the _client_ over the
   connection we dialed; the deployment becomes the HTTP/2 _server_ on it.
3. **Handshake:** the cloud opens `GET /_/start-tunnel`; we answer with the
   environment credentials plus advisory diagnostic ids
   (`tunnel-worker-id` and `tunnel-connection-id`) and receive the tunnel
   confirmation (including the public `proxy-url`) as HTTP/2 trailers.
4. **Serve:** each invocation arrives as one HTTP/2 stream. The tunnel's
   `/<scheme>/<host>/<port>` destination prefix is stripped and the request
   is handed to the SDK's own endpoint handler (full-duplex streaming —
   `BIDI_STREAM`), exactly as if it had arrived on a local listener. For
   `connectTunnel`, the `/http/in-process/9080/` deployment URL segment is
   vestigial: this package does not dial a local `:9080` socket.
5. **Verify:** every forwarded request carries Restate's request-identity
   JWT (`x-restate-jwt-v1`). Verification is delegated to the SDK against
   `signingPublicKey`, so only requests signed by _your_ environment are
   served.
6. **Reconnect** on disconnect with jittered exponential backoff.
   Authorization failures (`unauthorized`, `bad-tunnel-name`) are **fatal**
   — they surface on `connection.error` / `connection.ready` instead of
   hammering the auth path.
7. **Drain gracefully:** the engine advertises `supports-drain`. When
   Restate Cloud rolls a tunnel node it sends `/_/drain-tunnel`; the engine
   immediately dials a replacement while the old connection keeps serving
   its in-flight invocations (up to `drainGraceMs`, default 120s) — zero
   dropped requests across cloud rollovers.
8. **Shut down gracefully:** the engine advertises `supports-client-drain`.
   On `shutdown()` or the default `SIGTERM` handler, each live connection
   sends HTTP/2 GOAWAY proactively, refuses any raced streams with the drain
   sentinel, drains in-flight invocations up to `drainGraceMs`, and then
   closes the h2 session gracefully. The final forced close is only used after
   the grace window expires.

## API

```ts
function connectTunnel(options: ConnectTunnelOptions): TunnelConnection;

interface TunnelConnection {
  close(): Promise<void>; // stop reconnecting + close
  shutdown(opts?: { graceMs?: number }): Promise<void>; // graceful drain + close
  readonly ready: Promise<void>; // first successful handshake (rejects on fatal)
  readonly connectionCount: number;
  readonly tunnelName: string | undefined; // learned from the handshake
  readonly proxyUrl: string | undefined; // proxy base for this tunnel
  readonly deploymentUrl: string | undefined; // ready-made registration URL
  readonly tunnelUrl: string | undefined;
  readonly error: Error | undefined; // set on fatal (no more reconnects)
}
```

Key options (see `ConnectTunnelOptions` for the full surface and defaults):

| Option                                          | Meaning                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| `region` / `tunnelServersSrv` / `tunnelServers` | Tunnel server discovery — exactly one; one connection per resolved server   |
| `resolveIntervalMs`                             | SRV re-resolution cadence (30s; Node hides DNS TTLs)                        |
| `environmentId`                                 | `env_...` — the environment to tunnel to                                    |
| `authToken`                                     | Cloud API key (`key_...`, Full role) presented in the handshake             |
| `signingPublicKey`                              | `publickeyv1_...` — request-identity verification (required)                |
| `tunnelName`                                    | The deployment's identity — unique per deployment, shared by its replicas   |
| `tunnelWorkerId`                                | Stable SDK worker/process diagnostic id; defaults to `RESTATE_TUNNEL_WORKER_ID` or hostname-based |
| `startupReady`                                  | One-shot startup readiness gate; no tunnel connections are dialed until it completes |
| `startupReadyTimeoutMs`                         | Fatal deadline for `startupReady` (120s; only used when `startupReady` is set) |
| `services`                                      | Same shape `restate.serve` accepts                                          |
| `tls`                                           | Default on (system trust, ALPN `h2`); object form for CA/mTLS               |
| `connectTimeoutMs`                              | TCP+TLS dial deadline (5s, mirrors the standalone client)                   |
| `reconnectRetryPolicy`                          | Jittered exponential backoff `{ initialInterval, maxInterval, exponentiationFactor }` (10ms → 120s, reset after a stable connection) |
| `supportsDrain` / `drainGraceMs`                | Graceful-drain handover on cloud rollovers (on, 120s grace)                 |
| `supportsClientDrain` / `gracefulShutdown`      | Client shutdown drain with h2 GOAWAY and default `SIGTERM` handling         |
| `pingIntervalMs/TimeoutMs/MaxMissed`            | Liveness watchdog (75s cadence)                                             |
| `maxConcurrentStreams` etc.                     | HTTP/2 tuning for high-concurrency serving                                  |

## Install

```bash
npm install @restatedev/restate-sdk-tunnel @restatedev/restate-sdk
```

`@restatedev/restate-sdk` is a peer dependency.

## Post-quantum TLS

The tunnel connection uses hybrid post-quantum key exchange
(`X25519MLKEM768`) when the JavaScript runtime supports it. There is nothing to
configure: the client uses the runtime's TLS defaults, and Restate Cloud's
tunnel servers accept the hybrid group.

| Runtime                                 | Key exchange with Restate Cloud                                 | Group named in logs |
| --------------------------------------- | --------------------------------------------------------------- | ------------------- |
| Node.js 26                              | `X25519MLKEM768`                                                | yes                 |
| Node.js 24.19 and later                 | `X25519MLKEM768`                                                | yes                 |
| Node.js 24.5 to 24.18                   | `X25519MLKEM768`                                                | no                  |
| Node.js 22.20 and later                 | `X25519MLKEM768`                                                | no                  |
| Node.js 24.0 to 24.4, 22.19 and earlier | `X25519`, not post-quantum                                      | yes                 |
| Bun 1.4.5 (tested)                      | `X25519MLKEM768`                                                | no                  |
| Deno 2.9.8 (tested)                     | supports `X25519MLKEM768`; which group is chosen is not visible | no                  |

Node.js added the hybrid group when it moved to OpenSSL 3.5 (22.20.0 and
24.5.0). `process.versions.openssl` shows the version a runtime ships.

To check what a deployment uses, pass `tunnelDiagnosticLogger`. The first TLS
connection of the process logs its key exchange:

```
tunnel: TLS key exchange X25519MLKEM768
```

Runtimes that do not name the hybrid group log
`hybrid ML-KEM (this runtime does not name it)` instead. A classical group is
logged as a warning:

```
tunnel: TLS key exchange X25519 is not post-quantum. Node.js 22.20+ or 24.5+ (OpenSSL 3.5) offers X25519MLKEM768; ...
```

Every connection also logs `kx=...` in its `connected socket` line.

## Scope and status

- Serves the deployment **in-process** — this package does not proxy to a
  separate local service, and does not expose the standalone tunnel client's
  "remote proxy" (local ingress/admin forwarding) feature.
- Multi-homed like the standalone client: one connection per resolved
  tunnel server (per IP for SRV discovery), each with its own reconnect
  loop; the server set is reconciled as DNS changes. A fatal handshake on
  any connection (`unauthorized`, `bad-tunnel-name`) stops the whole
  tunnel — the credentials are shared.
- **Requires a tunnel server with standard-h2 control traffic** (ALPN `h2`
  advertised on the tunnel listener, `:authority` on control requests).
  Older tunnel servers complete the TLS handshake without a negotiated
  protocol and are rejected by this client with a clear log message.
- Node-only (uses `node:tls`, `node:http2`, `node:dns`). Node ≥ 22.
