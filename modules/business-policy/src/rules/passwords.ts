import { secretLabels } from "../sanitize.js";
import type { Rule } from "../types.js";

function scan(text: string): string[] {
  return secretLabels(text);
}

export const passwords: Rule = {
  id: "passwords",
  describe: "Passwords, API keys, tokens, private keys, credentials in URLs.",
  scan,
};
