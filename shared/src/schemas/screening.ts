import { z } from "zod";

export const screeningAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
});

export const screeningAnswersSchema = z.array(screeningAnswerSchema);

export type ScreeningAnswer = z.infer<typeof screeningAnswerSchema>;
