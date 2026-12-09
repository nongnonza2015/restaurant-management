import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      // Next 16's lint config ships this rule as a warning. The project is clean, so it is an error here:
      // a page that sets state straight from an effect costs an extra render. Load data inside an async
      // function in the effect (setState after the first await) and read the Bangkok date with
      // useBangkokToday() from lib/use-today.ts, which cannot be read while rendering (Cache Components).
      "react-hooks/set-state-in-effect": "error",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
