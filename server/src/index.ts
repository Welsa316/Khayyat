import { env } from "./env";
import { createApp } from "./app";

const app = createApp();

app.listen(env.port, () => {
  console.log(`khayyat server listening on http://localhost:${env.port}`);
});
