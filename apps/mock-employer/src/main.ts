import { startMockEmployer } from "./server.js";

const port = Number(process.env.MOCK_EMPLOYER_PORT ?? 4600);
const mock = await startMockEmployer(port);
console.log(`mock employer on ${mock.url} (application form: ${mock.url}/mockingbird/jobs/4001)`);
