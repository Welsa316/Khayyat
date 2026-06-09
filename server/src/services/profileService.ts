import type { Prisma } from "@prisma/client";
import type { CreateProfileInput, UpdateProfileInput } from "@khayyat/shared";
import { prisma } from "../db/client";
import { getDefaultUserId } from "../db/seed";
import { HttpError } from "../middleware/error";

export async function listProfiles() {
  const userId = await getDefaultUserId();
  return prisma.masterProfile.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
  });
}

export async function getProfile(id: string) {
  const profile = await prisma.masterProfile.findUnique({ where: { id } });
  if (!profile) throw new HttpError(404, "Profile not found");
  return profile;
}

export async function createProfile(input: CreateProfileInput) {
  const userId = await getDefaultUserId();
  if (input.isDefault) await clearDefault(userId);
  const existing = await prisma.masterProfile.count({ where: { userId } });
  return prisma.masterProfile.create({
    data: {
      userId,
      label: input.label,
      data: input.data as Prisma.InputJsonValue,
      // First profile becomes the default automatically.
      isDefault: input.isDefault ?? existing === 0,
    },
  });
}

export async function updateProfile(id: string, input: UpdateProfileInput) {
  const profile = await getProfile(id);
  if (input.isDefault) await clearDefault(profile.userId);
  return prisma.masterProfile.update({
    where: { id },
    data: {
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.data !== undefined ? { data: input.data as Prisma.InputJsonValue } : {}),
      ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
    },
  });
}

async function clearDefault(userId: string) {
  await prisma.masterProfile.updateMany({
    where: { userId, isDefault: true },
    data: { isDefault: false },
  });
}
