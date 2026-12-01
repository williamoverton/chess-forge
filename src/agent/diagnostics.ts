import type { AssistantMessage } from '@earendil-works/pi-ai';

export type DiagnosticFields = Record<string, string | number | boolean>;
export type DiagnosticLog = (event: string, fields: DiagnosticFields) => void;

export class GenerationFailure extends Error {
  // Details contain only fixed classifications and bounded diagnostic metadata.
  readonly code: string;
  readonly userMessage: string;
  readonly details: DiagnosticFields;
  constructor(code: string, userMessage: string, details: DiagnosticFields = {}) {
    super(userMessage);
    this.code = code;
    this.userMessage = userMessage;
    this.details = details;
    this.name = 'GenerationFailure';
  }
}

export type ProviderStopReason = AssistantMessage['stopReason'] | 'none';

export function providerFailure(status: number | undefined, stopReason: ProviderStopReason, message: string | undefined) {
  // SDK diagnostics can contain provider bodies and user content. Use them only
  // for classification; never attach them to a failure or send them to a logger.
  const text = message ?? '';
  const httpStatus = status !== undefined && status >= 400 ? status : undefined;
  const details = { stopReason, ...(status === undefined ? {} : { status }) };
  if (httpStatus === 402 || ((httpStatus === 403 || httpStatus === undefined) && /spend limit|insufficient credits|payment required/i.test(text))) {
    return new GenerationFailure('provider_billing', 'The generation service has insufficient credits or reached its spending limit.', details);
  }
  if (httpStatus === 401 || httpStatus === 403 || (httpStatus === undefined && /invalid api key|authentication failed/i.test(text))) {
    return new GenerationFailure('provider_auth', 'The generation service did not authorize this request.', details);
  }
  if (httpStatus === 429 || (httpStatus === undefined && /rate limit(?:ed| exceeded)|too many requests/i.test(text))) {
    return new GenerationFailure('provider_rate_limit', 'The generation service is rate limited. Try again shortly.', details);
  }
  if (httpStatus === 404 || httpStatus === 503 || /no endpoints found|no (?:available )?providers? found/i.test(text)) {
    return new GenerationFailure('provider_model_unavailable', 'The generation model is currently unavailable.', details);
  }
  if (/unsupported (?:parameter|value|reasoning|tool)|unknown (?:parameter|field)|unrecognized (?:request argument|parameter|field)|(?:reasoning[._ ]effort|reasoning effort|tool_choice|response_format).{0,80}(?:not (?:supported|allowed)|must be|invalid)|invalid (?:value|option).{0,80}(?:reasoning[._ ]effort|tool_choice|response_format)/i.test(text)) {
    return new GenerationFailure('provider_unsupported_parameter', 'The generation service rejected a request parameter.', details);
  }
  if (httpStatus === 400 || httpStatus === 422) {
    return new GenerationFailure('provider_request_rejected', 'The generation service rejected the request.', details);
  }
  if (stopReason === 'aborted' || httpStatus === 408 || httpStatus === 502 || httpStatus === 504
    || /\b(?:connection error|fetch failed|network error|timed? out|socket hang up|ECONNRESET|ENOTFOUND|EAI_AGAIN|stream ended without finish_reason)\b/i.test(text)) {
    return new GenerationFailure('provider_transport', 'The connection to the generation service did not complete. Try again.', details);
  }
  return new GenerationFailure('provider_error', 'The generation service returned an error. Try again.', details);
}

const EXACT_REASONS: Record<string, string> = {
  'Submission needs a nonempty title.': 'missing_title',
  'RULES.md is missing. Write the rules before submitting.': 'missing_rules',
  'RULES.md must be nonempty and at most 6000 characters.': 'invalid_rules_length',
  'Virtual file not found. Use list to see available paths.': 'missing_workspace_file',
  'game.js is empty.': 'empty_source',
  'Plug-in source must be nonempty and at most 96 KiB': 'invalid_source_size',
  'Plug-in player counts must be distinct integers between 2 and 4': 'invalid_player_counts',
  'Plug-in sandbox exceeded its time limit': 'sandbox_timeout',
  'Could not start the plug-in sandbox': 'sandbox_start_failed',
  'Plug-in sandbox stopped unexpectedly': 'sandbox_crashed',
  'Plug-in sandbox exited without a result': 'sandbox_no_result',
  'Plug-in sandbox is busy; try again shortly': 'sandbox_busy',
  'Plug-in initialization exceeded its instruction limit': 'instruction_limit',
  'Plug-in output exceeds 256 KiB': 'output_limit',
  'createState returned different states for the same seed': 'nondeterministic_initial_state',
  'Board uses a nonexistent seat': 'invalid_board_seat',
  'Next turn refers to a nonexistent seat': 'invalid_next_turn',
  'Duplicate blocked cell': 'duplicate_blocked_cell',
  'Pieces cannot overlap each other or blocked cells': 'overlapping_pieces',
  'Invalid board pieces array': 'invalid_board_pieces',
  'Invalid board blocked array': 'invalid_blocked_cells',
  'applyMove must return a state': 'missing_applied_state',
  'eval is not supported': 'sandbox_evaluator_unavailable',
  'That move ID is not legal in this position for this seat.': 'illegal_test_move',
  'Exact text not found.': 'edit_miss',
  'Exact text is not unique.': 'ambiguous_edit',
  'Virtual workspace is full.': 'workspace_full',
  'Only game.js, RULES.md, and draft/<name>.js or draft/<name>.txt are writable.': 'invalid_write_path',
};

export type ToolFailureDetails = DiagnosticFields & {
  category: 'sandbox' | 'validation';
  reason: string;
};

export function toolFailureDetails(error: unknown): ToolFailureDetails {
  const message = error instanceof Error ? error.message : '';
  const count = /^([234]) players: /.exec(message);
  const detail = count ? message.slice(count[0].length) : message;
  const method = /^(createState|legalMoves|applyMove|view) (?:failed(?::|$)|exceeded its instruction limit$)/.exec(detail)?.[1];
  const reason = (Object.hasOwn(EXACT_REASONS, detail) ? EXACT_REASONS[detail] : undefined)
    ?? (detail.startsWith('Unknown art ID: ') ? 'unknown_art_id'
      : detail.startsWith('Invalid test setup: ') ? 'invalid_test_seat_or_count'
      : detail.startsWith('Duplicate move ID: ') ? 'duplicate_move_id'
      : /^Move .* is outside the board$/.test(detail) ? 'move_outside_board'
      : /^Seat [0-3] has no moves on its turn; return a result when play ends$/.test(detail) ? 'no_moves_without_result'
      : /^Could not load plug-in(?::|$)/.test(detail) ? 'plugin_load_failed'
      : method !== undefined ? (detail.endsWith('exceeded its instruction limit') ? 'instruction_limit' : 'plugin_method_failed')
      : /^(?:Expected an object with fields: |Expected an array of up to |[A-Za-z ]+ must be (?:an integer|nonempty text))/.test(detail) ? 'invalid_plugin_data'
      : error instanceof SyntaxError ? 'invalid_json'
      : 'unclassified');
  return {
    category: reason.startsWith('sandbox_') ? 'sandbox' : 'validation',
    reason,
    ...(count ? { players: Number(count[1]) } : {}),
    ...(method === undefined ? {} : { method }),
  };
}
