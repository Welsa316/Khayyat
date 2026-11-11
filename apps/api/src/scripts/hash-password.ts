// Prints an ADMIN_PASSWORD_HASH for the given password (read from stdin).
import { hashPassword } from "../auth/password.js";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", async () => {
  const password = input.trim();
  if (password.length < 12) {
    console.error("Use a password of at least 12 characters.");
    process.exit(1);
  }
  console.log(await hashPassword(password));
});
