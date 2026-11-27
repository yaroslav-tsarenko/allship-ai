import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  { ignores: [".next/**", "node_modules/**", "drizzle/**", "tools/**", "marketing/**", "_to_delete/**", ".next-test/**", ".claude/**", "next-env.d.ts"] },
];

export default config;
