/**
 * Fill a running install with the demo family, for testing the whole app by hand.
 *
 *   pnpm --filter @financer/api exec tsx src/demo/demo-seed-cli.ts [--url http://127.0.0.1:3200]
 *
 * The install must allow sign-up (REGISTRATION=open, or empty with REGISTRATION=first). The demo sign-in is
 * printed at the end. Running it twice adds nothing the second time.
 */
import { todayIn } from "@financer/core";
import { DEMO_LOGIN, type DemoApi, seedDemo } from "./demo-seed.js";

const urlArg = process.argv.indexOf("--url");
const BASE = (urlArg > -1 ? process.argv[urlArg + 1] : process.env.DEMO_URL) ?? "http://127.0.0.1:3200";
let cookie = "";

const api: DemoApi = {
  async call(method, url, body) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const res = await fetch(`${BASE}${url}`, {
        method,
        headers: {
          "content-type": "application/json",
          "x-financer-csrf": "1",
          ...(cookie ? { cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0] ?? cookie;
      if (res.status === 429) {
        // the install's own rate limit: wait out the minute rather than hammer it
        await new Promise((r) => setTimeout(r, 7_000));
        continue;
      }
      const text = await res.text();
      let json: unknown = {};
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text };
      }
      return { status: res.status, json };
    }
    throw new Error(`Rate limited too long on ${method} ${url}`);
  },
};

const summary = await seedDemo(api, { today: todayIn() });
console.log(JSON.stringify(summary, null, 2));
console.log(
  `\nSign in at ${BASE} with ${DEMO_LOGIN.email} (the password is DEMO_LOGIN.password in demo-seed.ts)`,
);
