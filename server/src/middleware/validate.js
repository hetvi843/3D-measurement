// ASC 3D Takeoff — request validation middleware.
//
// Factory that runs a Zod schema against a chosen part of the request (default: body),
// replaces it with the parsed/normalized result, and converts Zod failures into the
// project's typed ValidationError (→ 400 with field details) via the error handler.

import { ValidationError } from '../auth/auth.errors.js';

/**
 * @param {import('zod').ZodTypeAny} schema
 * @param {'body'|'query'|'params'} [source]
 */
export const validate =
  (schema, source = 'body') =>
  (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(new ValidationError('Validation failed', details));
    }
    req[source] = result.data;
    next();
  };

export default validate;
