/**
 * The review form starts each required answer with a sentence for the learner to
 * finish (Esther, 26 December 2026), and needs at least 8 words of their own.
 * The website uses the same starters and rules: keep the two in step.
 */
export const STARTERS = {
  mostUseful: "Before this course, I … Now, I …",
  improve: "This course would be even better if …",
  recommend: "I would recommend this course to … because …",
};
export const MIN_WORDS = 8;

const NOTHING = /^(nil|nill|none|nothing|no|n\/?a|ok(ay)?|good|yes|fine|nice|great|all good|-+|\.+)$/i;
// Words of the starter itself do not count towards the learner's own words.
const STARTER_WORDS = new Set(
  Object.values(STARTERS)
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean),
);

/** How many words the learner wrote themselves (the starter's words do not count). */
export function ownWords(text = "") {
  return String(text)
    .toLowerCase()
    .replace(/…|\.\.\./g, " ")
    .replace(/[^a-z0-9'\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STARTER_WORDS.has(w)).length;
}

/** Returns a friendly problem message, or "" when the answer is fine. */
export function answerProblem(text = "") {
  const t = String(text).trim();
  if (!t) return "Please answer every question.";
  if (NOTHING.test(t)) return "Please tell us in a full sentence. It helps the next learner decide.";
  if (t.includes("…") || t.includes("...")) return "Please replace the dots (…) with your own words.";
  if (ownWords(t) < MIN_WORDS) return `Please write a little more: at least ${MIN_WORDS} words of your own for each question.`;
  return "";
}
