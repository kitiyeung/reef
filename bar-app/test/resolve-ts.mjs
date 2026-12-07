// Lets node --test load the app's extensionless TypeScript imports ("./wrap" -> "./wrap.ts").
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts")) return next(specifier + ".ts", context);
    throw err;
  }
}`),
);
