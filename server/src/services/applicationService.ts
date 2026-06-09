import { Prisma } from "@prisma/client";
import type { ApplicationStatus, UpdateApplicationInput } from "@khayyat/shared";
import { prisma } from "../db/client";
import { getDefaultUserId } from "../db/seed";
import { HttpError } from "../middleware/error";

const APPLICATION_INCLUDE = {
  profile: { select: { id: true, label: true } },
  jobDescription: { select: { id: true, title: true, company: true } },
} satisfies Prisma.TailoredApplicationInclude;

export async function listApplications(status?: ApplicationStatus) {
  const userId = await getDefaultUserId();
  return prisma.tailoredApplication.findMany({
    where: { userId, ...(status ? { status } : {}) },
    include: APPLICATION_INCLUDE,
    orderBy: { updatedAt: "desc" },
  });
}

export async function getApplication(id: string) {
  const application = await prisma.tailoredApplication.findUnique({
    where: { id },
    include: APPLICATION_INCLUDE,
  });
  if (!application) throw new HttpError(404, "Application not found");
  return application;
}

export async function updateApplication(id: string, input: UpdateApplicationInput) {
  await getApplication(id);
  return prisma.tailoredApplication.update({
    where: { id },
    data: {
      ...(input.tailoredResume !== undefined
        ? {
            tailoredResume:
              input.tailoredResume === null
                ? Prisma.JsonNull
                : (input.tailoredResume as Prisma.InputJsonValue),
          }
        : {}),
      ...(input.coverLetter !== undefined ? { coverLetter: input.coverLetter } : {}),
      ...(input.screeningAnswers !== undefined
        ? {
            screeningAnswers:
              input.screeningAnswers === null
                ? Prisma.JsonNull
                : (input.screeningAnswers as Prisma.InputJsonValue),
          }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    include: APPLICATION_INCLUDE,
  });
}
