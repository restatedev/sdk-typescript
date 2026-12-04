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
import {
  gen,
  iface,
  object,
  serde,
  serdes,
  service,
  workflow,
} from "../src/index.js";
import { createEndpointHandler } from "@restatedev/restate-sdk/fetch";

// A shared contract carrying service- and handler-level documentation/metadata.
const documented = iface.service(
  "documented",
  {
    greet: iface.json<string, string>({
      description: "Greets the caller",
      metadata: { visibility: "public" },
    }),
  },
  { description: "A documented service", metadata: { owner: "team-a" } }
);

describe("gen iface.implement — documentation/metadata", () => {
  test("folds contract docs into the generated definition", () => {
    const def = iface.implement(documented, {
      handlers: {
        greet: (name: string) =>
          gen(function* () {
            return name;
          }),
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = def as any;
    expect(d.description).toBe("A documented service");
    expect(d.metadata).toEqual({ owner: "team-a" });
  });
});

describe("gen definitions carry the effective handler serdes", () => {
  test("implement() propagates service-level options.serde", () => {
    const contract = iface.service("genSerdeSvc", {
      echo: iface.json<Uint8Array, Uint8Array>(),
      empty: iface.serdes({ input: serde.empty, output: serde.empty }),
    });
    const def = iface.implement(contract, {
      handlers: {
        echo: (x: Uint8Array) =>
          gen(function* () {
            return x;
          }),
        empty: () =>
          gen(function* () {
            // nothing
          }),
      },
      options: { serde: serde.binary },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handlers = (def as any)._handlers;
    expect(handlers.echo._inputSerde).toBe(serde.binary);
    expect(handlers.echo._outputSerde).toBe(serde.binary);
    // Explicit contract serdes win over options.serde
    expect(handlers.empty._inputSerde).toBe(serde.empty);
    expect(handlers.empty._outputSerde).toBe(serde.empty);
  });

  test("service() propagates service-level options.serde", () => {
    const def = service({
      name: "genSerdeSvc2",
      handlers: {
        echo: (x: Uint8Array) =>
          gen(function* () {
            return x;
          }),
      },
      options: { serde: serde.binary },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handlers = (def as any)._handlers;
    expect(handlers.echo._inputSerde).toBe(serde.binary);
    expect(handlers.echo._outputSerde).toBe(serde.binary);
  });

  test("object() propagates per-handler serde, explicit serdes win", () => {
    const def = object({
      name: "genSerdeObj",
      handlers: {
        echo: (x: Uint8Array) =>
          gen(function* () {
            return x;
          }),
        typed: serdes({ input: serde.json, output: serde.json }, (x: string) =>
          gen(function* () {
            return x;
          })
        ),
        plain: (x: string) =>
          gen(function* () {
            return x;
          }),
      },
      options: {
        handlers: {
          echo: { serde: serde.binary, shared: true },
          typed: { serde: serde.binary },
        },
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handlers = (def as any)._handlers;
    expect(handlers.echo._inputSerde).toBe(serde.binary);
    expect(handlers.echo._outputSerde).toBe(serde.binary);
    expect(handlers.echo._shared).toBe(true);
    expect(handlers.typed._inputSerde).toBe(serde.json);
    expect(handlers.typed._outputSerde).toBe(serde.json);
    expect(handlers.plain._inputSerde).toBeUndefined();
  });

  test("workflow() propagates service-level options.serde", () => {
    const def = workflow({
      name: "genSerdeWf",
      handlers: {
        run: (x: Uint8Array) =>
          gen(function* () {
            return x;
          }),
        status: () =>
          gen(function* () {
            return new Uint8Array();
          }),
      },
      options: { serde: serde.binary },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handlers = (def as any)._handlers;
    expect(handlers.run._inputSerde).toBe(serde.binary);
    expect(handlers.status._outputSerde).toBe(serde.binary);
  });
});

async function discover(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  def: any
): Promise<{
  ty: string;
  handlers: { name: string; ty?: string }[];
}> {
  const handler = createEndpointHandler({ services: [def] });
  const res = await handler(
    new Request("http://localhost/discover", {
      headers: {
        accept: "application/vnd.restate.endpointmanifest.v5+json",
      },
    })
  );
  expect(res.status).toBe(200);
  const manifest = (await res.json()) as {
    services: {
      name: string;
      ty: string;
      handlers: { name: string; ty?: string }[];
    }[];
  };
  const svc = manifest.services.find((s) => s.name === def.name);
  if (!svc) throw new Error(`service ${def.name} not in discovery`);
  return svc;
}

describe("gen iface.implement — object shared/exclusive handlers", () => {
  const counter = iface.object("genCounter", {
    add: iface.json<number, number>(),
    get: iface.shared.json<void, number>(),
  });

  const impl = () =>
    iface.implement(counter, {
      handlers: {
        add: (n: number) =>
          gen(function* () {
            return n;
          }),
        get: () =>
          gen(function* () {
            return 0;
          }),
      },
    });

  test("registers contract-shared handlers as SHARED in discovery", async () => {
    const svc = await discover(impl());
    expect(svc.ty).toEqual("VIRTUAL_OBJECT");
    expect(svc.handlers.find((h) => h.name === "add")?.ty).toEqual("EXCLUSIVE");
    expect(svc.handlers.find((h) => h.name === "get")?.ty).toEqual("SHARED");
  });

  test("marks the descriptor of contract-shared handlers as shared", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handlers = (impl() as any)._handlers;
    expect(handlers.get._shared).toBe(true);
    expect(handlers.add._shared).toBe(false);
  });
});
