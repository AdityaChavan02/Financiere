import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

/** An error whose message is safe to show to the caller. Anything else becomes a generic 500. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const notFound = (what = "Not found") => new HttpError(404, "not_found", what);
export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, "bad_request", message, details);
export const forbidden = (message = "You do not have permission to do that") =>
  new HttpError(403, "forbidden", message);
export const unauthorized = (message = "Please sign in") => new HttpError(401, "unauthorized", message);
export const conflict = (message: string) => new HttpError(409, "conflict", message);

interface PgLikeError {
  code?: string;
  constraint?: string;
}

/** Fastify error handler: structured problem JSON, no stack traces or SQL in responses. */
export function errorHandler(err: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): void {
  if (err instanceof HttpError) {
    void reply
      .status(err.status)
      .send({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    void reply.status(400).send({
      error: {
        code: "validation_failed",
        message: "Some fields are not valid",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
    return;
  }
  // a malformed number that slipped past validation is the caller's mistake, not ours
  if (err instanceof SyntaxError && /BigInt/.test(err.message)) {
    void reply.status(400).send({ error: { code: "bad_request", message: "A number is malformed" } });
    return;
  }
  const pg = err as PgLikeError;
  if (pg.code === "23505") {
    void reply.status(409).send({ error: { code: "duplicate", message: "That already exists" } });
    return;
  }
  if (pg.code === "23503") {
    void reply
      .status(409)
      .send({ error: { code: "in_use", message: "That is still used by other records" } });
    return;
  }
  if (pg.code === "22P02" || pg.code === "22003") {
    void reply
      .status(400)
      .send({ error: { code: "bad_request", message: "A value is out of range or malformed" } });
    return;
  }
  const status = (err as FastifyError).statusCode;
  if (status && status >= 400 && status < 500) {
    void reply
      .status(status)
      .send({ error: { code: (err as FastifyError).code ?? "bad_request", message: err.message } });
    return;
  }
  request.log.error({ err }, "unhandled error");
  void reply.status(500).send({ error: { code: "internal", message: "Something went wrong on our side" } });
}
