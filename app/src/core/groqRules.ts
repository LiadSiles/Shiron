/** Pure rules for talking to Groq: models and error mapping. The network calls are in src/api/groq.ts. */
import { AiError, httpError, parseRetryAfter } from './ai';

export const GROQ_API = 'https://api.groq.com/openai/v1';

/** Tried in order; each model has its own free-tier quota, so a 429 moves to the next. */
export const TRANSCRIPTION_MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo'] as const;
/** Both support strict JSON-schema structured output on Groq. */
export const CHAT_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] as const;

/** Free tier upload limit for transcription. */
export const MAX_TRANSCRIPTION_BYTES = 25 * 1024 * 1024;

export function errorFromGroq(status: number, body: string, headers: (name: string) => string | null): AiError {
  let message = `Groq ${status}`;
  try {
    message = JSON.parse(body)?.error?.message ?? message;
  } catch {
    /* keep default */
  }
  const retryAfter = ['retry-after', 'x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens'].reduce<number | null>(
    (found, name) => found ?? parseRetryAfter(headers(name)),
    null,
  );
  return httpError('groq', status, message, { retryAfter });
}
