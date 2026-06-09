import { env } from "./env";
import { createApp } from "./app";
import { getDefaultUserId } from "./db/seed";

const app = createApp();

app.listen(env.port, async () => {
  await getDefaultUserId();
  console.log(`khayyat server listening on http://localhost:${env.port}`);
});
