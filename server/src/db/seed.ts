import { prisma } from "./client";

// Phase 1 is single-user: every record hangs off this seeded local user so the
// schema stays ready for multi-user and the Phase 2 extension.
const DEFAULT_USER_EMAIL = "local@khayyat.local";

let cachedUserId: string | null = null;

export async function getDefaultUserId(): Promise<string> {
  if (cachedUserId) return cachedUserId;
  const user = await prisma.user.upsert({
    where: { email: DEFAULT_USER_EMAIL },
    create: { email: DEFAULT_USER_EMAIL, name: "Local user" },
    update: {},
  });
  cachedUserId = user.id;
  return user.id;
}
