/** Client for the parser and analysis API (POST /api/parse). */

import { ServiceError } from './lexerApi.js';

export async function runSyntaxAnalysis(source, { signal } = {}) {
  let response;
  try {
    response = await fetch('/api/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ServiceError(
      'NETWORK',
      'Could not reach the IR Studio server. Start it with "npm start" and open the app from that address.'
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new ServiceError(
      'BAD_RESPONSE',
      `The server sent an unexpected response (HTTP ${response.status}). Make sure the app is running with "npm start".`
    );
  }

  if (!response.ok) {
    throw new ServiceError(
      data?.error?.code || 'HTTP_ERROR',
      data?.error?.message || `Request failed (HTTP ${response.status}).`
    );
  }

  return data;
}
