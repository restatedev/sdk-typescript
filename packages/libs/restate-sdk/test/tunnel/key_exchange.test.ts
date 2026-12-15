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

import { describe, expect, test } from "vitest";
import { describeKeyExchange } from "../../src/endpoint/tunnel/key_exchange.js";

// Shapes observed from TLSSocket.getEphemeralKeyInfo() against Restate Cloud's
// tunnel servers and local OpenSSL 3.5 servers.
describe("describeKeyExchange", () => {
  test("names hybrid and classical groups as the runtime reports them", () => {
    expect(
      describeKeyExchange(
        { type: "TLSGroup", name: "X25519MLKEM768" },
        "TLSv1.3",
        true
      )
    ).toEqual({ description: "X25519MLKEM768", postQuantum: true });
    expect(
      describeKeyExchange(
        { type: "ECDH", name: "X25519", size: 253 },
        "TLSv1.3",
        true
      )
    ).toEqual({ description: "X25519", postQuantum: false });
  });

  test("reads an empty result by protocol and runtime", () => {
    // Node.js before 24.19 and Bun: unnamed on TLS 1.3 means a hybrid group.
    expect(describeKeyExchange({}, "TLSv1.3", true).postQuantum).toBe(true);
    // Deno names nothing, and TLS 1.2 may have no ephemeral key at all.
    expect(describeKeyExchange({}, "TLSv1.3", false).postQuantum).toBe(
      undefined
    );
    expect(describeKeyExchange({}, "TLSv1.2", true).postQuantum).toBe(
      undefined
    );
    expect(describeKeyExchange(null, null, true).postQuantum).toBe(undefined);
  });
});
