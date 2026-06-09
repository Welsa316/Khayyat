import type { RequestHandler } from "express";
import type { ZodTypeAny, z } from "zod";

/** Parse req.body with the given schema; ZodError falls through to the error handler. */
export function validateBody<S extends ZodTypeAny>(schema: S): RequestHandler {
  return (req, _res, next) => {
    req.body = schema.parse(req.body) as z.infer<S>;
    next();
  };
}
