// ASC 3D Takeoff — AI subsystem errors.
//
// Extends the shared AppError hierarchy (lib/AppError.js) so the AI module reuses the ONE
// error contract every other module uses: the central errorHandler renders
// `{ error: { code, message, details? } }` with the right status, and nothing AI-specific
// leaks into Express.

import { AppError } from '../lib/AppError.js';

/** 503 — the selected provider/engine has no credentials or its optional package is absent. */
export class AiNotConfiguredError extends AppError {
  constructor(message = 'AI provider is not configured', { code = 'AI_NOT_CONFIGURED', details } = {}) {
    super(message, { status: 503, code, details });
    this.name = 'AiNotConfiguredError';
  }
}

/** 502 — the upstream provider rejected the call or returned something unusable. */
export class AiProviderError extends AppError {
  constructor(message = 'AI provider request failed', { code = 'AI_PROVIDER_ERROR', details } = {}) {
    super(message, { status: 502, code, details });
    this.name = 'AiProviderError';
  }
}

/** 502 — the provider answered, but the answer was not the JSON contract we asked for. */
export class AiResponseError extends AppError {
  constructor(message = 'AI provider returned an unusable response', { code = 'AI_BAD_RESPONSE', details } = {}) {
    super(message, { status: 502, code, details });
    this.name = 'AiResponseError';
  }
}

/** 504 — the provider did not answer within AI_TIMEOUT_MS. */
export class AiTimeoutError extends AppError {
  constructor(message = 'AI provider timed out', { code = 'AI_TIMEOUT', details } = {}) {
    super(message, { status: 504, code, details });
    this.name = 'AiTimeoutError';
  }
}

export default AiProviderError;
