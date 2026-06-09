import { Router } from "express";
import { tailorRequestSchema } from "@khayyat/shared";
import { validateBody } from "../middleware/validate";
import { runTailor, type TailorEmitter } from "../services/tailoringService";

export const tailorRouter = Router();

// POST /api/tailor — streams generation over SSE and persists results as they land.
tailorRouter.post("/", validateBody(tailorRequestSchema), async (req, res) => {
  const controller = new AbortController();
  // req "close" fires once the body is consumed — only the response knows
  // about a real client disconnect mid-stream.
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const emitter: TailorEmitter = {
    meta: (data) => send("meta", data),
    partStart: (part) => send("part-start", { part }),
    chunk: (part, text) => send("chunk", { part, text }),
    partRetry: (part) => send("part-retry", { part }),
    partDone: (part, content) => send("part-done", { part, content }),
    partError: (part, message) => send("part-error", { part, message }),
    done: (applicationId) => send("done", { applicationId }),
  };

  try {
    await runTailor(req.body, emitter, controller.signal);
  } catch (err) {
    send("error", { message: err instanceof Error ? err.message : "Tailoring failed" });
  } finally {
    res.end();
  }
});
