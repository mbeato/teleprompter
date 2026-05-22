/**
 * Lowercases and strips non-alphanumerics. Used as the cheap exact-match key.
 */
export function normalize(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Reduces a word to a coarse phonetic key so that homophones and
 * mispronunciations collide. Not full Metaphone — a handful of rules that
 * cover the cases users actually hit when reading scripts aloud:
 *   - silent initial consonants (knight, gnaw, write)
 *   - 'ph' = 'f', 'gh' silent, 'ck' = 'k'
 *   - silent final 'e'
 *   - soft 'c' before e/i/y
 *   - collapsed double letters
 *   - all vowels (including 'y') treated identically
 *
 * Matching policy: equal phoneticKey == "sounds the same enough to count."
 */
export function phoneticKey(word: string): string {
  let s = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!s) return "";

  s = s.replace(/^(kn|gn|pn|wr|mn)/, (m) => m[1]);
  s = s.replace(/ph/g, "f");
  s = s.replace(/gh/g, "");
  s = s.replace(/ck/g, "k");

  s = s.replace(/c(?=[eiy])/g, "s");
  s = s.replace(/c/g, "k");

  if (s.length > 2) s = s.replace(/e$/, "");
  s = s.replace(/(.)\1+/g, "$1");
  s = s.replace(/[aeiouy]+/g, "A");

  s = s.replace(/z/g, "s");
  s = s.replace(/x/g, "ks");
  s = s.replace(/q/g, "k");

  return s;
}
