// ASC 3D Takeoff — normalize axios/backend errors into UI-friendly messages.
//
// The backend renders typed errors as { error: { code, message, details? } } (see
// server middleware/errorHandler.js). This pulls the best available message and maps a
// few transport/status cases to human copy.

export function apiErrorMessage(error, fallback = 'Something went wrong.') {
  if (!error) return fallback;

  // No response → network / proxy / server-down.
  if (error.request && !error.response) {
    return 'Cannot reach the server. Check your connection and try again.';
  }

  const status = error.response?.status;
  const apiMessage = error.response?.data?.error?.message;

  if (apiMessage) return apiMessage;
  if (status === 403) return 'You don’t have permission to view this.';
  if (status === 404) return 'The requested data was not found.';
  if (status >= 500) return 'The server ran into a problem. Please try again.';

  return error.message || fallback;
}

export default apiErrorMessage;
