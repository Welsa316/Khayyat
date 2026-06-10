import { prisma } from "./client";

// Phase 1 is single-user: every record hangs off this seeded local user so the
// schema stays ready for multi-user and the Phase 2 extension.
const DEFAULT_USER_EMAIL = "local@khayyat.local";

// Promise cache so concurrent cold-start callers share one upsert.
let userIdPromise: Promise<string> | null = null;

export function getDefaultUserId(): Promise<string> {
  userIdPromise ??= prisma.user
    .upsert({
      where: { email: DEFAULT_USER_EMAIL },
      create: { email: DEFAULT_USER_EMAIL, name: "Local user" },
      update: {},
    })
    .then((user) => user.id)
    .catch((err) => {
      userIdPromise = null;
      throw err;
    });
  return userIdPromise;
}
