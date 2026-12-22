/*
 * Copyright (c) 2023-2026 - Restate Software, Inc., Restate GmbH
 *
 * This file is part of the Restate SDK for Node.js/TypeScript,
 * which is released under the MIT license.
 *
 * You can find a copy of the license in file LICENSE in the root
 * directory of this repository or package, or at
 * https://github.com/restatedev/sdk-typescript/blob/main/LICENSE
 */

// Which key exchange a tunnel TLS session used, for the logs. Pure — no I/O.

export interface KeyExchange {
  /** For the log line, for example `X25519MLKEM768`. */
  readonly description: string;
  /** `false` only for a group the runtime named as classical. */
  readonly postQuantum: boolean | undefined;
}

/**
 * Describe the result of `TLSSocket.getEphemeralKeyInfo()`.
 *
 * Node.js names hybrid post-quantum groups only from 24.19 and 26; older
 * versions and Bun return `{}` for them but always name classical groups
 * (`X25519`, `prime256v1`). On TLS 1.3, which always uses an ephemeral key, an
 * empty result from those runtimes therefore means a hybrid group. Deno
 * returns `{}` for every group, so there it means nothing.
 */
export function describeKeyExchange(
  info: unknown,
  protocol: string | null,
  runtimeNamesClassicalGroups: boolean = !("Deno" in globalThis)
): KeyExchange {
  const name =
    typeof info === "object" &&
    info !== null &&
    "name" in info &&
    typeof info.name === "string"
      ? info.name
      : undefined;
  if (name !== undefined) {
    return { description: name, postQuantum: /MLKEM/i.test(name) };
  }
  if (protocol === "TLSv1.3" && runtimeNamesClassicalGroups) {
    return {
      description: "hybrid ML-KEM (this runtime does not name it)",
      postQuantum: true,
    };
  }
  return {
    description: "not reported by this runtime",
    postQuantum: undefined,
  };
}
