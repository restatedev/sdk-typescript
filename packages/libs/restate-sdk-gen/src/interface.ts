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
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-assignment */

import type * as restate from "@restatedev/restate-sdk";
import {
  type HandlerDescriptor,
  type Descriptor,
  type ServiceDescriptor,
  type ObjectDescriptor,
  type WorkflowDescriptor,
  type ImplementedServiceDefinition,
  type ImplementedObjectDefinition,
  type ImplementedWorkflowDefinition,
  type ImplementedDefinition,
  type InferInput,
  type InferOutput,
} from "@restatedev/restate-sdk-core";
import type { Operation } from "./operation.js";
import {
  type GenHandlerOpts,
  type GenObjectHandlerOpts,
  type GenWorkflowHandlerOpts,
  service as _defineService,
  object as _defineObject,
  workflow as _defineWorkflow,
} from "./define.js";

// The pure interface declarators (`json`/`serdes`/`schemas`) and the
// `iface.service/object/workflow` factories now live in
// @restatedev/restate-sdk-core and are re-exported through this package's
// `iface` namespace (see index.ts). InferInput/InferOutput are re-exported for
// API Extractor traceability.
export type { InferInput, InferOutput };

// =============================================================================
// implement() — bind generator handlers to a service interface (contract)
// =============================================================================

/** @internal */
export type ImplementHandlers<H extends Record<string, HandlerDescriptor>> = {
  [K in keyof H]: (input: InferInput<H[K]>) => Operation<InferOutput<H[K]>>;
};

export function implement<
  P extends string,
  H extends Record<string, HandlerDescriptor>,
>(
  iface: ServiceDescriptor<P, H>,
  config: {
    handlers: ImplementHandlers<H>;
    options?: restate.ServiceOptions & {
      handlers?: Partial<Record<keyof H, GenHandlerOpts>>;
    };
  }
): ImplementedServiceDefinition<P, H>;

export function implement<
  P extends string,
  H extends Record<string, HandlerDescriptor>,
>(
  iface: ObjectDescriptor<P, H>,
  config: {
    handlers: ImplementHandlers<H>;
    options?: restate.ObjectOptions & {
      handlers?: Partial<Record<keyof H, GenObjectHandlerOpts>>;
    };
  }
): ImplementedObjectDefinition<P, H>;

export function implement<
  P extends string,
  H extends Record<string, HandlerDescriptor>,
>(
  iface: WorkflowDescriptor<P, H>,
  config: {
    handlers: ImplementHandlers<H>;
    options?: restate.WorkflowOptions & {
      handlers?: Partial<Record<keyof H, GenWorkflowHandlerOpts>>;
    };
  }
): ImplementedWorkflowDefinition<P, H>;

export function implement(
  iface: Descriptor<any, any, any>,
  config: {
    handlers: Record<string, any>;
    options?: any;
  }
): ImplementedDefinition<any, any, any> {
  // Build HandlerDef entries from interface descriptors + implementation fns.
  // Contract-declared per-handler docs/metadata (defaults) are merged with any
  // per-handler opts passed to implement() (which override), and threaded
  // through `options.handlers` — define.ts spreads those onto the SDK handler.
  const handlerEntries: Record<string, any> = {};
  const contractHandlerOpts: Record<string, Record<string, unknown>> = {};
  for (const [name, desc] of Object.entries(
    iface._handlers as Record<string, HandlerDescriptor>
  )) {
    const genFn = config.handlers[name];
    if (!genFn) throw new Error(`implement(): missing handler "${name}"`);
    // Object with _genFn triggers isHandlerDef() check in define.ts factories
    handlerEntries[name] = {
      _genFn: genFn,
      _inputSerde: desc._inputSerde,
      _outputSerde: desc._outputSerde,
    };
    const contractOpts: Record<string, unknown> = {};
    if (desc._description !== undefined) {
      contractOpts.description = desc._description;
    }
    if (desc._metadata !== undefined) {
      contractOpts.metadata = desc._metadata;
    }
    // Object handlers: the contract's shared/exclusive marker selects the
    // handler kind (define.ts object() reads it from options.handlers.<n>.shared).
    if (iface._kind === "object" && desc._shared) {
      contractOpts.shared = true;
    }
    if (Object.keys(contractOpts).length > 0) {
      contractHandlerOpts[name] = contractOpts;
    }
  }

  const { handlers: userHandlerOpts, ...restOptions } = (config.options ??
    {}) as {
    handlers?: Record<string, Record<string, unknown>>;
    [key: string]: unknown;
  };
  const mergedHandlerOpts: Record<string, Record<string, unknown>> = {};
  for (const name of Object.keys(iface._handlers as Record<string, unknown>)) {
    const merged: Record<string, unknown> = {
      ...contractHandlerOpts[name],
      ...userHandlerOpts?.[name],
    };
    if (Object.keys(merged).length > 0) {
      mergedHandlerOpts[name] = merged;
    }
  }

  const common = {
    name: iface.name,
    handlers: handlerEntries,
    // Service-level docs come from the contract; per-handler docs are merged
    // into options.handlers below (contract defaults, implement() overrides).
    description: iface._description,
    metadata: iface._metadata,
    options: { ...restOptions, handlers: mergedHandlerOpts },
  };

  if (iface._kind === "service") {
    return _defineService(common) as any;
  } else if (iface._kind === "object") {
    return _defineObject(common) as any;
  } else {
    return _defineWorkflow(common) as any;
  }
}
