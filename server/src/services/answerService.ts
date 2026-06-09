import type { CreateAnswerInput } from "@khayyat/shared";
import { prisma } from "../db/client";
import { getDefaultUserId } from "../db/seed";

export async function listAnswers() {
  const userId = await getDefaultUserId();
  return prisma.savedAnswer.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}

export async function createAnswer(input: CreateAnswerInput) {
  const userId = await getDefaultUserId();
  return prisma.savedAnswer.create({
    data: {
      userId,
      question: input.question,
      answer: input.answer,
      tags: input.tags,
    },
  });
}
