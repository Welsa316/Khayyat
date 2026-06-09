import type { Request, RequestHandler } from "express";
import type { ZodTypeAny, z } from "zod";
import { HttpError } from "./error";

/** Parse req.body with the given schema; ZodError falls through to the error handler. */
export function validateBody<S extends ZodTypeAny>(schema: S): RequestHandler {
  return (req, _res, next) => {
    req.body = schema.parse(req.body) as z.infer<S>;
    next();
  };
}

/** Express 5 types route params as string | string[] | undefined — narrow to string. */
export function param(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new HttpError(400, `Missing route parameter: ${name}`);
  }
  return value;
}
