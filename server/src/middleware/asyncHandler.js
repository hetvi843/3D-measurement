// ASC 3D Takeoff — asyncHandler.
//
// Express 4 does not catch rejected promises from async route handlers, so an unhandled
// rejection would hang the request. Wrapping a handler forwards any thrown/rejected
// error to `next()` and thus to the central error handler.

export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

export default asyncHandler;
