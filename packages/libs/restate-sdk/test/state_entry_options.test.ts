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

import { describe, expect, expectTypeOf, it, vi } from "vitest";
import * as restate from "../src/index.js";
import { ContextImpl } from "../src/context_impl.js";
import type * as vm from "../src/endpoint/handlers/vm/sdk_shared_core_wasm_bindings.js";
import type { WasmInput } from "../src/endpoint/handlers/vm/sdk_shared_core_wasm_bindings.js";
import type { InputReader } from "../src/endpoint/handlers/types.js";
import { HandlerKind } from "../src/types/rpc.js";
import type { JournalValueCodec, Serde } from "@restatedev/restate-sdk-core";

function createTestContext(defaultSerde?: Serde<unknown>) {
  let nextHandle = 1;
  let lastCommandIndex = 0;
  let pendingValue: vm.WasmAsyncResultValue = "Empty";

  const sysGetStateCalls: Array<{ key: string; name?: string | null }> = [];
  const sysSetStateCalls: Array<{
    key: string;
    buffer: Uint8Array;
    name?: string | null;
  }> = [];

  const mockVm = {
    is_processing: () => true,
    last_command_index: () => lastCommandIndex,
    sys_get_state: vi.fn((key: string, name?: string | null) => {
      lastCommandIndex += 1;
      sysGetStateCalls.push({ key, name });
      return nextHandle++;
    }),
    sys_set_state: vi.fn(
      (key: string, buffer: Uint8Array, name?: string | null) => {
        lastCommandIndex += 1;
        sysSetStateCalls.push({ key, buffer, name });
      }
    ),
    is_completed: vi.fn(() => true),
    take_notification: vi.fn(() => pendingValue),
    take_output: vi.fn(() => new Uint8Array(0)),
  } as unknown as vm.WasmVM;

  const input = {
    invocation_id: "inv_test",
    random_seed: 1n,
    key: "obj-key",
    headers: [],
    input: new Uint8Array(0),
  } as unknown as WasmInput;

  const request = {
    target: {
      service: "TestObj",
      handler: "run",
      toString: () => "TestObj/run",
    },
    id: restate.InvocationIdParser.fromString("inv_test"),
    headers: new Map(),
    attemptHeaders: new Map(),
    body: new Uint8Array(0),
    extraArgs: [],
    attemptCompletedSignal: new AbortController().signal,
  };

  const invocationEndPromise = Promise.withResolvers<void>();
  // Prevent unhandled rejection if a negative test aborts the attempt.
  invocationEndPromise.promise.catch(() => {});

  const emptyReader: InputReader = {
    next: () => Promise.resolve({ done: true, value: undefined }),
    return: () => Promise.resolve({ done: true, value: undefined }),
    throw: () => Promise.resolve({ done: true, value: undefined }),
    [Symbol.asyncIterator]() {
      return this;
    },
  };
  const outputWriter = {
    write: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  const identityCodec: JournalValueCodec = {
    encode: (value) => value,
    decode: (value) => Promise.resolve(value),
  };

  const ctx = new ContextImpl(
    mockVm,
    input,
    console,
    HandlerKind.EXCLUSIVE,
    console,
    request,
    invocationEndPromise,
    emptyReader,
    outputWriter,
    identityCodec,
    defaultSerde ? { defaultSerde } : undefined
  );

  return {
    ctx,
    invocationEndPromise: invocationEndPromise.promise,
    sysGetStateCalls,
    sysSetStateCalls,
    setNextGetResult: (value: vm.WasmAsyncResultValue) => {
      pendingValue = value;
    },
  };
}

describe("ContextImpl.get and set with EntryOptions", () => {
  it("uses default serde and forwards EntryOptions.name when serde is omitted in get()", async () => {
    const { ctx, invocationEndPromise, sysGetStateCalls, setNextGetResult } =
      createTestContext();
    setNextGetResult({
      Success: new TextEncoder().encode(JSON.stringify({ count: 7 })),
    });

    const value = await Promise.race([
      ctx.get<{ count: number }>("counter", { name: "read-counter" }),
      invocationEndPromise,
    ]);

    expect(value).toEqual({ count: 7 });
    expect(sysGetStateCalls).toEqual([
      { key: "counter", name: "read-counter" },
    ]);
  });

  it("uses default serde and forwards EntryOptions.name when serde is omitted in set()", () => {
    const { ctx, sysSetStateCalls } = createTestContext();

    ctx.set("counter", { count: 8 }, { name: "write-counter" });

    expect(sysSetStateCalls).toHaveLength(1);
    expect(sysSetStateCalls[0]?.key).toBe("counter");
    expect(sysSetStateCalls[0]?.name).toBe("write-counter");
    expect(
      JSON.parse(new TextDecoder().decode(sysSetStateCalls[0]?.buffer))
    ).toEqual({ count: 8 });
  });

  it("supports empty EntryOptions ({}) without mistaking it for a Serde", async () => {
    const {
      ctx,
      invocationEndPromise,
      sysGetStateCalls,
      sysSetStateCalls,
      setNextGetResult,
    } = createTestContext();
    setNextGetResult({
      Success: new TextEncoder().encode(JSON.stringify("hello")),
    });

    const value = await Promise.race([
      ctx.get<string>("greeting", {}),
      invocationEndPromise,
    ]);
    ctx.set("greeting", "world", {});

    expect(value).toBe("hello");
    expect(sysGetStateCalls).toEqual([{ key: "greeting", name: undefined }]);
    expect(sysSetStateCalls).toHaveLength(1);
    expect(sysSetStateCalls[0]?.name).toBeUndefined();
    expect(
      JSON.parse(new TextDecoder().decode(sysSetStateCalls[0]?.buffer))
    ).toBe("world");
  });

  it("preserves explicit custom Serde and defaultSerde overrides", async () => {
    const customDefault: Serde<string> = {
      serialize: (v) => new TextEncoder().encode(`default:${v}`),
      deserialize: (b) => new TextDecoder().decode(b).replace(/^default:/, ""),
    };
    const customExplicit: Serde<string> = {
      serialize: (v) => new TextEncoder().encode(`explicit:${v}`),
      deserialize: (b) => new TextDecoder().decode(b).replace(/^explicit:/, ""),
    };

    const {
      ctx,
      invocationEndPromise,
      sysGetStateCalls,
      sysSetStateCalls,
      setNextGetResult,
    } = createTestContext(customDefault);

    // Omitted serde uses executionOptions.defaultSerde + options
    ctx.set("k1", "a", { name: "set-default" });
    setNextGetResult({ Success: new TextEncoder().encode("default:a") });
    expect(
      await Promise.race([
        ctx.get<string>("k1", { name: "get-default" }),
        invocationEndPromise,
      ])
    ).toBe("a");

    // Explicit undefined serde + options still works
    ctx.set("k2", "b", undefined, { name: "set-undef" });
    setNextGetResult({ Success: new TextEncoder().encode("default:b") });
    expect(
      await Promise.race([
        ctx.get<string>("k2", undefined, { name: "get-undef" }),
        invocationEndPromise,
      ])
    ).toBe("b");

    // Explicit custom serde + options
    ctx.set("k3", "c", customExplicit, { name: "set-explicit" });
    setNextGetResult({ Success: new TextEncoder().encode("explicit:c") });
    expect(
      await Promise.race([
        ctx.get("k3", customExplicit, { name: "get-explicit" }),
        invocationEndPromise,
      ])
    ).toBe("c");

    // Explicit custom serde without options
    ctx.set("k4", "d", customExplicit);
    setNextGetResult({ Success: new TextEncoder().encode("explicit:d") });
    expect(
      await Promise.race([ctx.get("k4", customExplicit), invocationEndPromise])
    ).toBe("d");

    expect(sysGetStateCalls).toEqual([
      { key: "k1", name: "get-default" },
      { key: "k2", name: "get-undef" },
      { key: "k3", name: "get-explicit" },
      { key: "k4", name: undefined },
    ]);
    expect(
      sysSetStateCalls.map((c) => ({
        key: c.key,
        name: c.name,
        text: new TextDecoder().decode(c.buffer),
      }))
    ).toEqual([
      { key: "k1", name: "set-default", text: "default:a" },
      { key: "k2", name: "set-undef", text: "default:b" },
      { key: "k3", name: "set-explicit", text: "explicit:c" },
      { key: "k4", name: undefined, text: "explicit:d" },
    ]);
  });

  it("typechecks EntryOptions overloads on ObjectContext, ObjectSharedContext, WorkflowContext, and WorkflowSharedContext", () => {
    const checkTypes = async (
      objCtx: restate.ObjectContext,
      sharedObjCtx: restate.ObjectSharedContext,
      typedObjCtx: restate.ObjectContext<{ count: number; label: string }>,
      typedSharedObjCtx: restate.ObjectSharedContext<{
        count: number;
        label: string;
      }>,
      wfCtx: restate.WorkflowContext,
      wfSharedCtx: restate.WorkflowSharedContext
    ) => {
      const a = await objCtx.get<number>("k", { name: "read-k" });
      expectTypeOf(a).toEqualTypeOf<number | null>();
      objCtx.set("k", 123, { name: "write-k" });
      objCtx.set<number>("k", 123, { name: "write-k-typed" });
      objCtx.set("k", 123, {});

      const b = await sharedObjCtx.get<string>("k", { name: "shared-read" });
      expectTypeOf(b).toEqualTypeOf<string | null>();

      const c = await typedObjCtx.get("count", { name: "read-count" });
      expectTypeOf(c).toEqualTypeOf<number | null>();
      typedObjCtx.set("count", 42, { name: "write-count" });

      const d = await typedSharedObjCtx.get("label", { name: "read-label" });
      expectTypeOf(d).toEqualTypeOf<string | null>();

      const e = await wfCtx.get<boolean>("flag", { name: "wf-read" });
      expectTypeOf(e).toEqualTypeOf<boolean | null>();
      wfCtx.set("flag", true, { name: "wf-write" });

      const f = await wfSharedCtx.get<boolean>("flag", {
        name: "wf-shared-read",
      });
      expectTypeOf(f).toEqualTypeOf<boolean | null>();
    };

    expect(typeof checkTypes).toBe("function");
  });
});
