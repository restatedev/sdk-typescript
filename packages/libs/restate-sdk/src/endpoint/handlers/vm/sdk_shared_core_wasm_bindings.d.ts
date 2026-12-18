/* tslint:disable */
/* eslint-disable */
/**
 * Retryable failure of a `ctx.run` attempt.
 *
 * `code` and `metadata` are propagated to the terminal failure, in case the retry policy gives up.
 */
export interface WasmRetryableFailure {
  code: number;
  message: string;
  stacktrace: string | undefined;
  metadata: WasmFailureMetadata[];
}

export interface WasmAwakeable {
  id: string;
  handle: number;
}

export interface WasmCallHandle {
  invocation_id_completion_id: number;
  call_completion_id: number;
}

export interface WasmExponentialRetryConfig {
  initial_interval: number | undefined;
  factor: number;
  max_interval: number | undefined;
  max_attempts: number | undefined;
  max_duration: number | undefined;
}

export interface WasmFailure {
  code: number;
  message: string;
  metadata: WasmFailureMetadata[];
}

export interface WasmFailureMetadata {
  key: string;
  value: string;
}

export interface WasmRun {
  replayed: boolean;
  handle: number;
}

export interface WasmSendHandle {
  invocation_id_completion_id: number;
}

export type WasmAsyncResultValue =
  | "NotReady"
  | "Empty"
  | { Success: Uint8Array }
  | { Failure: WasmFailure }
  | { StateKeys: string[] }
  | { InvocationId: string };

export type WasmDoProgressResult =
  | "AnyCompleted"
  | "WaitExternalProgress"
  | { ExecuteRun: number }
  | "CancelSignalReceived"
  | { EphemeralNotificationReady: number };

export type WasmUnresolvedFuture =
  | { Single: number }
  | { FirstCompleted: WasmUnresolvedFuture[] }
  | { AllCompleted: WasmUnresolvedFuture[] }
  | { FirstSucceededOrAllFailed: WasmUnresolvedFuture[] }
  | { AllSucceededOrFirstFailed: WasmUnresolvedFuture[] }
  | { Unknown: WasmUnresolvedFuture[] };

export enum LogLevel {
  TRACE = 0,
  DEBUG = 1,
  INFO = 2,
  WARN = 3,
  ERROR = 4,
}

export enum WasmCommandType {
  Input = 0,
  Output = 1,
  GetState = 2,
  GetStateKeys = 3,
  SetState = 4,
  ClearState = 5,
  ClearAllState = 6,
  GetPromise = 7,
  PeekPromise = 8,
  CompletePromise = 9,
  Sleep = 10,
  Call = 11,
  OneWayCall = 12,
  SendSignal = 13,
  Run = 14,
  AttachInvocation = 15,
  GetInvocationOutput = 16,
  CompleteAwakeable = 17,
  CancelInvocation = 18,
}

/**
 * Deployment a call or send runs on. Anything other than `None` requires service protocol V9.
 */
export enum WasmDeploymentAffinity {
  /**
   * Run on the latest deployment of the called service.
   */
  None = 0,
  /**
   * Run on the caller's deployment if it can, otherwise on the latest deployment of the called service.
   */
  Preferred = 1,
  /**
   * Run only on the caller's deployment. If it can't, the callee fails.
   */
  Required = 2,
}

export class WasmHeader {
  free(): void;
  [Symbol.dispose](): void;
  constructor(key: string, value: string);
  readonly key: string;
  readonly value: string;
}

export class WasmIdentityVerifier {
  free(): void;
  [Symbol.dispose](): void;
  constructor(keys: string[]);
  verify_identity(path: string, headers: WasmHeader[]): void;
}

export class WasmInput {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  readonly headers: WasmHeader[];
  readonly idempotency_key: string | undefined;
  readonly input: Uint8Array;
  readonly invocation_id: string;
  readonly key: string;
  readonly limit_key: string | undefined;
  readonly random_seed: bigint;
  readonly scope: string | undefined;
}

/**
 * How the state machine should behave when it hits a journal mismatch (non-determinism) error.
 */
export enum WasmJournalMismatchBehavior {
  /**
   * Follow the normal retry policy.
   */
  Retry = 0,
  /**
   * Pause the invocation instead of retrying.
   */
  Pause = 1,
  /**
   * Fail the invocation terminally instead of retrying.
   */
  Fail = 2,
}

export class WasmResponseHead {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  readonly headers: WasmHeader[];
  readonly status_code: number;
}

export class WasmVM {
  free(): void;
  [Symbol.dispose](): void;
  do_progress(future: WasmUnresolvedFuture): WasmDoProgressResult;
  ephemeral_state_get(key: string): number;
  get_response_head(): WasmResponseHead;
  is_completed(handle: number): boolean;
  is_processing(): boolean;
  is_ready_to_execute(): boolean;
  last_command_index(): number;
  constructor(
    headers: WasmHeader[],
    log_level: LogLevel,
    logger_id: number,
    disable_payload_checks: boolean,
    explicit_cancellation: boolean,
    on_journal_mismatch: WasmJournalMismatchBehavior
  );
  notify_error(error_message: string, stacktrace?: string | null): void;
  notify_error_for_next_command(
    error_message: string,
    stacktrace: string | null | undefined,
    wasm_command_type: WasmCommandType
  ): void;
  notify_error_for_specific_command(
    error_message: string,
    stacktrace: string | null | undefined,
    wasm_command_type: WasmCommandType,
    command_index: number,
    command_name?: string | null
  ): void;
  notify_error_with_delay_override(
    error_message: string,
    stacktrace?: string | null,
    delay_override?: bigint | null
  ): void;
  notify_input(buffer: Uint8Array): void;
  notify_input_closed(): void;
  propose_run_completion_failure(handle: number, value: WasmFailure): void;
  propose_run_completion_failure_transient(
    handle: number,
    failure: WasmRetryableFailure,
    attempt_duration: bigint,
    config?: WasmExponentialRetryConfig | null
  ): void;
  propose_run_completion_failure_transient_with_delay_override(
    handle: number,
    failure: WasmRetryableFailure,
    attempt_duration: bigint,
    delay_override?: bigint | null,
    max_retry_attempts_override?: number | null,
    max_retry_duration_override?: bigint | null
  ): void;
  propose_run_completion_failure_transient_with_pause(
    handle: number,
    failure: WasmRetryableFailure,
    attempt_duration: bigint
  ): void;
  propose_run_completion_success(handle: number, buffer: Uint8Array): void;
  sys_attach_invocation(invocation_id: string): number;
  sys_awakeable(): WasmAwakeable;
  sys_call(
    service: string,
    handler: string,
    buffer: Uint8Array,
    key: string | null | undefined,
    headers: WasmHeader[],
    idempotency_key: string | null | undefined,
    scope: string | null | undefined,
    limit_key: string | null | undefined,
    name: string | null | undefined,
    affinity: WasmDeploymentAffinity
  ): WasmCallHandle;
  sys_cancel_invocation(target_invocation_id: string): void;
  sys_clear_all_state(name?: string | null): void;
  sys_clear_state(key: string, name?: string | null): void;
  sys_complete_awakeable_failure(id: string, value: WasmFailure): void;
  sys_complete_awakeable_success(id: string, buffer: Uint8Array): void;
  sys_complete_promise_failure(key: string, value: WasmFailure): number;
  sys_complete_promise_success(key: string, buffer: Uint8Array): number;
  sys_complete_signal_failure(
    invocation_id: string,
    signal_name: string,
    value: WasmFailure
  ): void;
  sys_complete_signal_success(
    invocation_id: string,
    signal_name: string,
    buffer: Uint8Array
  ): void;
  sys_end(): void;
  sys_get_invocation_output(invocation_id: string): number;
  sys_get_promise(key: string): number;
  sys_get_state(key: string, name?: string | null): number;
  sys_get_state_keys(name?: string | null): number;
  sys_input(): WasmInput;
  sys_peek_promise(key: string): number;
  sys_run(name: string): WasmRun;
  sys_send(
    service: string,
    handler: string,
    buffer: Uint8Array,
    key: string | null | undefined,
    headers: WasmHeader[],
    delay: bigint | null | undefined,
    idempotency_key: string | null | undefined,
    scope: string | null | undefined,
    limit_key: string | null | undefined,
    name: string | null | undefined,
    affinity: WasmDeploymentAffinity
  ): WasmSendHandle;
  sys_set_state(key: string, buffer: Uint8Array, name?: string | null): void;
  sys_signal(signal_name: string): number;
  sys_sleep(millis: bigint, name?: string | null): number;
  sys_write_output_failure(value: WasmFailure): void;
  sys_write_output_success(buffer: Uint8Array): void;
  take_ephemeral_notification(
    ephemeral_notification_handle: number
  ): WasmAsyncResultValue;
  take_notification(handle: number): WasmAsyncResultValue;
  take_output(): Uint8Array;
}

export function cancel_handle(): number;

/**
 * This will set the log level of the overall log subscriber.
 */
export function set_log_level(level: LogLevel): void;

/**
 * Setups the WASM module
 */
export function start(): void;
