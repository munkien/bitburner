/**
 * String contracts: Generate IP Addresses, Sanitize Parentheses in Expression,
 * Find All Valid Math Expressions, the two ciphers.
 */
import { PROBLEM_CONSTANTS } from "./constants";
import { asInteger, asPair, asString, ContractDataError } from "./input";

/** Every way to split the digit string into four valid octets (no leading zeros). */
export function generateIPAddresses(data: unknown): string[] {
  const digits = asString(data);
  const { ipOctetCount, ipOctetMax, ipOctetMaxDigits } = PROBLEM_CONSTANTS;
  const out: string[] = [];
  const walk = (start: number, octets: string[]): void => {
    if (octets.length === ipOctetCount) {
      if (start === digits.length) out.push(octets.join("."));
      return;
    }
    for (let len = 1; len <= ipOctetMaxDigits && start + len <= digits.length; len++) {
      const part = digits.slice(start, start + len);
      if (part.length > 1 && part.startsWith("0")) break;
      if (Number(part) > ipOctetMax) break;
      walk(start + len, [...octets, part]);
    }
  };
  walk(0, []);
  return out;
}

function isBalanced(s: string): boolean {
  let depth = 0;
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

/** All distinct strings reachable by removing the fewest parentheses that are balanced. */
export function sanitizeParenthesesInExpression(data: unknown): string[] {
  const expression = asString(data);
  let level = new Set([expression]);
  for (;;) {
    const valid = [...level].filter(isBalanced);
    if (valid.length > 0) return valid;
    const next = new Set<string>();
    for (const s of level) {
      for (let i = 0; i < s.length; i++) {
        if (s[i] === "(" || s[i] === ")") next.add(s.slice(0, i) + s.slice(i + 1));
      }
    }
    level = next;
  }
}

/** All ways to insert +, -, * between the digits so the expression equals the target. */
export function findAllValidMathExpressions(data: unknown): string[] {
  const [digitsRaw, targetRaw] = asPair(data);
  const digits = asString(digitsRaw);
  const target = asInteger(targetRaw);
  if (!/^\d+$/.test(digits)) throw new ContractDataError("a digit string", digitsRaw);
  const out: string[] = [];
  const walk = (pos: number, expr: string, value: number, last: number): void => {
    if (pos === digits.length) {
      if (value === target) out.push(expr);
      return;
    }
    for (let end = pos + 1; end <= digits.length; end++) {
      if (end > pos + 1 && digits[pos] === "0") break;
      const operand = Number(digits.slice(pos, end));
      const text = digits.slice(pos, end);
      if (pos === 0) {
        walk(end, text, operand, operand);
      } else {
        walk(end, `${expr}+${text}`, value + operand, operand);
        walk(end, `${expr}-${text}`, value - operand, -operand);
        walk(end, `${expr}*${text}`, value - last + last * operand, last * operand);
      }
    }
  };
  walk(0, "", 0, 0);
  return out;
}

function shiftLetter(letter: string, shift: number): string {
  const { alphabetSize, upperA } = PROBLEM_CONSTANTS;
  const index = letter.charCodeAt(0) - upperA;
  if (index < 0 || index >= alphabetSize) {
    throw new ContractDataError("uppercase letters and spaces", letter);
  }
  return String.fromCharCode(
    ((((index + shift) % alphabetSize) + alphabetSize) % alphabetSize) + upperA,
  );
}

/** `[plaintext, k]` → plaintext with every letter shifted left by k; spaces kept. */
export function encryptionICaesarCipher(data: unknown): string {
  const [plainRaw, shiftRaw] = asPair(data);
  const shift = asInteger(shiftRaw);
  return [...asString(plainRaw)].map((ch) => (ch === " " ? ch : shiftLetter(ch, -shift))).join("");
}

/** `[plaintext, keyword]` → Vigenère ciphertext (keyword letter i shifts plaintext letter i). */
export function encryptionIIVigenereCipher(data: unknown): string {
  const [plainRaw, keyRaw] = asPair(data);
  const key = asString(keyRaw);
  if (key.length === 0) throw new ContractDataError("a non-empty keyword", keyRaw);
  return [...asString(plainRaw)]
    .map((ch, i) =>
      ch === " " ? ch : shiftLetter(ch, key.charCodeAt(i % key.length) - PROBLEM_CONSTANTS.upperA),
    )
    .join("");
}
