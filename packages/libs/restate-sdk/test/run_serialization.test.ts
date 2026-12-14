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

import { describe, expect, test, vi } from "vitest";
import type { JournalValueCodec, Serde } from "@restatedev/restate-sdk-core";
import { ContextImpl } from "../src/context_impl.js";
import type { InvocationId, Request } from "../src/context.js";
import type {
  InputReader,
  OutputWriter,
} from "../src/endpoint/handlers/types.js";
import type {
  WasmFailure,
  WasmInput,
  WasmVM,
} from "../src/endpoint/handlers/vm/sdk_shared_core_wasm_bindings.js";
import { HandlerKind } from "../src/types/rpc.js";
import { TerminalError } from "../src/types/errors.js";

function createTestContext(journalValueCodec?: JournalValueCodec) {
  let completedValue:
    | { Success: Uint8Array }
    | { Failure: WasmFailure }
    | undefined;
  let runExecuted = false;

  const proposeRunCompletionSuccess = vi.fn(
    (_handle: number, value: Uint8Array) => {
      completedValue = { Success: value };
    }
  );
  const proposeRunCompletionFailure = vi.fn(
    (_handle: number, failure: WasmFailure) => {
      completedValue = { Failure: failure };
    }
  );
  const proposeRunCompletionFailureTransient = vi.fn();

  const fakeVm = {
    sys_run: vi.fn(() => ({ handle: 1, replayed: false })),
    last_command_index: vi.fn(() => 0),
    take_notification: vi.fn(() => completedValue ?? "NotReady"),
    do_progress: vi.fn(() => {
      if (completedValue !== undefined) {
        return "AnyCompleted";
      }
      if (!runExecuted) {
        runExecuted = true;
        return { ExecuteRun: 1 };
      }
      return "WaitExternalProgress";
    }),
    take_output: vi.fn(() => new Uint8Array()),
    is_processing: vi.fn(() => true),
    notify_input_closed: vi.fn(),
    propose_run_completion_success: proposeRunCompletionSuccess,
    propose_run_completion_failure: proposeRunCompletionFailure,
    propose_run_completion_failure_transient:
      proposeRunCompletionFailureTransient,
    propose_run_completion_failure_transient_with_delay_override: vi.fn(),
    propose_run_completion_failure_transient_with_pause: vi.fn(),
  } as unknown as WasmVM;

  const input = {
    invocation_id: "inv_test",
    random_seed: 1n,
    key: "",
    headers: [],
    input: new Uint8Array(),
    idempotency_key: undefined,
    scope: undefined,
    limit_key: undefined,
  } as unknown as WasmInput;

  const request: Request = {
    target: { service: "Test", handler: "run" },
    id: "inv_test" as InvocationId,
    headers: new Map(),
    attemptHeaders: new Map(),
    body: new Uint8Array(),
    extraArgs: [],
    attemptCompletedSignal: new AbortController().signal,
  };

  const invocationEndPromise = Promise.withResolvers<void>();
  // Attach a catch handler so we can inspect attempt-abort rejections without unhandledRejection.
  let abortedWith: unknown;
  const attemptAborted = invocationEndPromise.promise.catch((e) => {
    abortedWith = e;
    throw e;
  });

  const inputReader: InputReader = {
    next: () => new Promise(() => {}),
  };
  const outputWriter: OutputWriter = {
    write: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };

  const codec: JournalValueCodec = journalValueCodec ?? {
    encode: (entry) => entry,
    decode: (entry) => Promise.resolve(entry),
  };

  const ctx = new ContextImpl(
    fakeVm,
    input,
    console,
    HandlerKind.SERVICE,
    console,
    request,
    invocationEndPromise,
    inputReader,
    outputWriter,
    codec
  );

  return {
    ctx,
    attemptAborted,
    getAbortedWith: () => abortedWith,
    proposeRunCompletionSuccess,
    proposeRunCompletionFailure,
    proposeRunCompletionFailureTransient,
  };
}

describe("ctx.run result serialization failures", () => {
  test("valid JSON-serializable result proposes run completion success", async () => {
    const h = createTestContext();
    const res = await h.ctx.run("ok-run", () => ({ amount: 10 }));
    expect(res).toEqual({ amount: 10 });
    expect(h.proposeRunCompletionSuccess).toHaveBeenCalledTimes(1);
    expect(h.proposeRunCompletionFailure).not.toHaveBeenCalled();
    expect(h.getAbortedWith()).toBeUndefined();
  });

  test("unserializable BigInt result proposes terminal run failure instead of aborting the attempt", async () => {
    const h = createTestContext();
    const outcome = await Promise.race([
      h.ctx
        .run("bigint-run", () => ({ amount: 10n }))
        .then(
          (val) => ({ kind: "resolved" as const, val }),
          (err) => ({ kind: "rejected" as const, err })
        ),
      h.attemptAborted.catch((err) => ({ kind: "aborted" as const, err })),
    ]);

    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") {
      expect(outcome.err).toBeInstanceOf(TerminalError);
      expect((outcome.err as TerminalError).message).toContain("BigInt");
    }
    expect(h.proposeRunCompletionFailure).toHaveBeenCalledTimes(1);
    expect(h.proposeRunCompletionFailureTransient).not.toHaveBeenCalled();
    expect(h.getAbortedWith()).toBeUndefined();
  });

  test("custom serde serialization failure proposes terminal run failure", async () => {
    const h = createTestContext();
    const failingSerde: Serde<{ ok: boolean }> = {
      contentType: "application/json",
      serialize: () => {
        throw new Error("custom serialize boom");
      },
      deserialize: () => ({ ok: true }),
    };

    const outcome = await Promise.race([
      h.ctx
        .run("custom-serde-run", () => ({ ok: true }), { serde: failingSerde })
        .then(
          (val) => ({ kind: "resolved" as const, val }),
          (err) => ({ kind: "rejected" as const, err })
        ),
      h.attemptAborted.catch((err) => ({ kind: "aborted" as const, err })),
    ]);

    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") {
      expect(outcome.err).toBeInstanceOf(TerminalError);
      expect((outcome.err as TerminalError).message).toContain(
        "custom serialize boom"
      );
    }
    expect(h.proposeRunCompletionFailure).toHaveBeenCalledTimes(1);
  });

  test("journalValueCodec encode failure proposes terminal run failure", async () => {
    const h = createTestContext({
      encode: () => {
        throw new Error("codec encode failed");
      },
      decode: (entry) => Promise.resolve(entry),
    });

    const outcome = await Promise.race([
      h.ctx
        .run("codec-run", () => ({ ok: true }))
        .then(
          (val) => ({ kind: "resolved" as const, val }),
          (err) => ({ kind: "rejected" as const, err })
        ),
      h.attemptAborted.catch((err) => ({ kind: "aborted" as const, err })),
    ]);

    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") {
      expect(outcome.err).toBeInstanceOf(TerminalError);
      expect((outcome.err as TerminalError).message).toContain(
        "codec encode failed"
      );
    }
    expect(h.proposeRunCompletionFailure).toHaveBeenCalledTimes(1);
  });
});
