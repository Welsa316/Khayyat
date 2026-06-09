import type { CreateJobInput } from "@khayyat/shared";
import { prisma } from "../db/client";
import { getDefaultUserId } from "../db/seed";
import { HttpError } from "../middleware/error";

export async function listJobs() {
  const userId = await getDefaultUserId();
  return prisma.jobDescription.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}

export async function getJob(id: string) {
  const job = await prisma.jobDescription.findUnique({ where: { id } });
  if (!job) throw new HttpError(404, "Job not found");
  return job;
}

export async function createJob(input: CreateJobInput) {
  const userId = await getDefaultUserId();
  return prisma.jobDescription.create({
    data: {
      userId,
      title: input.title,
      company: input.company ?? null,
      rawText: input.rawText,
      sourceUrl: input.sourceUrl ?? null,
    },
  });
}
