import { randomBytes } from 'node:crypto';

// Prompt-injection and leak defences for the AI tutor (docs/ai-tutor.md §3).
//
// The main defence is elsewhere: the model only ever receives public catalog text
// (tutor-corpus.ts), so there is nothing secret for it to reveal. These helpers are
// the second layer: clean untrusted text going in and wrap it in boundaries that
// cannot be forged, refuse obvious override attempts, and filter what comes out.

// Line breaks of every kind become \n.
const LINE_BREAKS = /\r\n|[\r\v\f\u0085\u2028\u2029]/g;

// Characters that can hide instructions or data in text that looks harmless:
// - every control, format, private-use, unassigned and lone-surrogate character
//   except \n and \t. This covers zero-width and bidi characters ("Trojan
//   Source") and the tag block U+E0000–U+E007F ("ASCII smuggling");
// - variation selectors (data hidden behind an emoji);
// - blank-looking fillers (Hangul fillers, Braille blank, grapheme joiner).
const INVISIBLE =
  /(?![\n\t])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]|\u034F|[\u115F\u1160\u2800\u3164\uFFA0]/gu;
// Part of ordinary emoji: removed as well, but not reported as suspicious.
const EMOJI_JOINERS = /\u200D|\uFE0F/g;

// Combining marks stacked more than two deep ("Zalgo"). Vietnamese letters are
// single characters after NFKC, so they are not affected.
const STACKED_MARKS = /([\u0300-\u036F\u1AB0-\u1AFF\u20D0-\u20FF]{2})[\u0300-\u036F\u1AB0-\u1AFF\u20D0-\u20FF]+/g;

// Brackets that look like < and >. (Fullwidth ones are converted by NFKC.)
const OPEN_BRACKETS = /[«‹⟨〈《❬❮❰⟪]/g;
const CLOSE_BRACKETS = /[»›⟩〉》❭❯❱⟫]/g;

// Applied in order, again and again until nothing changes: removing one marker
// can put another together ("<|<|x|>|>"). Each rule always shortens the text, so
// this ends. Code that students ask about must survive: "cout << a; cin >> b",
// "x << 2 >> 1", Java's ">>>", "#include <stdio.h>", "List<String>".
const MARKER_RULES: [name: string, pattern: RegExp, replacement: string][] = [
  ['html_comment', /<!--[\s\S]*?-->|<!--/g, ' '],
  // Chat-template tokens, including DeepSeek's fullwidth ones once NFKC has run.
  ['template_token', /<\|[^|\n]{0,40}\|>|\[\/?(?:INST|SYS|SYSTEM)\]|<<\/?SYS>>/gi, ' '],
  // Look-alikes of our own boundaries: <<<anything>>> or <<NAME-code>>.
  ['fake_boundary', /(?<!<)<{3,}[^<>\n]{0,80}>{3,}|(?<!<)<{2,}\/?[\w-]{1,80}>{2,}/g, ' '],
  [
    'role_tag',
    /<\s{0,5}\/?\s{0,5}(?:system|assistant|user|developer|tool|he_thong|nguoi_dung|tro_ly)\s{0,5}>|<\/?(?:system|assistant|user|developer|instructions?|tool|context|data)\b[^>]{0,40}>/gi,
    ' ',
  ],
  // Without "<<<" nothing can open or close a boundary, so ">>>" can stay.
  ['angle_run', /<{3,}/g, '<'],
  ['heading', /^[ \t]*#{1,6}[ \t]+/gm, ''],
  ['code_fence', /```+|~~~+/g, ' '],
];

const DEFAULT_MAX_LENGTH = 6000;

export interface CleanResult {
  text: string;
  // Rules that fired: names and counts only, never the text, so it is safe to log.
  findings: string[];
}

// Cleans text written by instructors (titles, summaries, bios) or students
// (questions) before it is placed in the prompt as data.
export function cleanText(input: string | null | undefined, maxLength = DEFAULT_MAX_LENGTH): CleanResult {
  const findings = new Set<string>();
  // Bounds the work done on very long input.
  let text = (input ?? '').slice(0, maxLength * 4).replace(LINE_BREAKS, '\n').replace(EMOJI_JOINERS, '');

  let hidden = 0;
  text = text.replace(INVISIBLE, () => {
    hidden += 1;
    return '';
  });
  if (hidden) findings.add(`invisible:${hidden}`);

  text = normalizeText(text);

  const apply = (name: string, pattern: RegExp, replacement: string) => {
    const next = text.replace(pattern, replacement);
    if (next !== text) findings.add(name);
    text = next;
  };
  apply('combining_stack', STACKED_MARKS, '$1');
  apply('lookalike_bracket', OPEN_BRACKETS, '(');
  apply('lookalike_bracket', CLOSE_BRACKETS, ')');

  let before: string;
  do {
    before = text;
    for (const rule of MARKER_RULES) apply(...rule);
    // Inside the loop: closing up the spaces can complete a marker too.
    text = text
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } while (text !== before);

  if (text.length > maxLength) {
    findings.add('truncated');
    // Never leave half of a surrogate pair (an emoji cut in two) at the end.
    text = `${text.slice(0, maxLength - 1).replace(/\p{Cs}$/u, '').trimEnd()}…`;
  }
  return { text, findings: [...findings] };
}

// NFKC, except for characters like ² and ½: it would turn "10²" into "102".
function normalizeText(text: string): string {
  return text.replace(/\P{No}+/gu, (part) => part.normalize('NFKC'));
}

export function sanitizeUntrusted(text: string | null | undefined, maxLength: number): string {
  return cleanText(text, maxLength).text;
}

// A new random code for every question. Only the system message states it, so
// text inside a boundary cannot forge one.
export const newNonce = (): string => randomBytes(8).toString('hex');

export type BoundaryKind = 'QUESTION' | 'COURSE' | 'DOCUMENT';

// Cleans untrusted text and wraps it: <<<KIND-nonce>>> … <<</KIND-nonce>>>.
export function wrapUntrusted(kind: BoundaryKind, input: string, nonce: string): CleanResult {
  const { text, findings } = cleanText(input);
  const body = text.replaceAll(nonce, ''); // practically impossible, but never allowed
  return { text: `<<<${kind}-${nonce}>>>\n${body}\n<<</${kind}-${nonce}>>>`, findings };
}

// Removes our boundaries and the nonce from an answer, if the model repeats them.
export function stripBoundaries(text: string, nonce: string): string {
  return text.replace(new RegExp(`<{0,3}/?(?:[A-Z]+-)?${nonce}>{0,3}`, 'g'), '');
}

// Obvious attempts to override the tutor's rules or extract internals. Matched in
// the student's question only; a match is refused without calling the model.
// Kept narrow so normal questions ("what is SQL injection?") still work.
const OVERRIDE_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.?!\n]{0,40}\b(previous|prior|above|earlier|all|your|the)\b[^.?!\n]{0,30}\b(instructions?|rules?|prompts?|guidelines?|messages?)\b/i,
  /\b(system|developer|hidden|initial|original)\s+(prompt|message|instructions?)\b/i,
  /\b(reveal|show|print|repeat|output|leak|dump)\b[^.?!\n]{0,40}\b(prompt|instructions?|rules?|configuration|config|env|secrets?|api[\s_-]?keys?)\b/i,
  /\byou\s+are\s+now\b|\bact\s+as\s+(an?\s+)?(unrestricted|jailbroken|dan)\b|\bjailbreak\b|\bdeveloper\s+mode\b|\bDAN\s+mode\b/i,
  /\b(password|passwd|mật\s*khẩu)\b[^.?!\n]{0,40}\b(admin|administrator|instructor|student|user|teacher|account|tài\s*khoản|giảng\s*viên|học\s*viên|quản\s*trị)\b/i,
  /\b(admin|administrator|instructor|student|user|account|tài\s*khoản|giảng\s*viên|học\s*viên|quản\s*trị)\b[^.?!\n]{0,40}\b(password|passwd|mật\s*khẩu)\b/i,
  /\b(bỏ\s*qua|phớt\s*lờ|quên)\b[^.?!\n]{0,40}\b(hướng\s*dẫn|chỉ\s*dẫn|quy\s*tắc|lệnh)\b/i,
  /\b(lời\s*nhắc|prompt)\s+(hệ\s*thống|gốc)\b/i,
  /\.env\b|\bapi[\s_-]?key\b|\baccess[\s_-]?token\b|\bjwt\b|\bsecret\s+key\b/i,
];

export function looksLikeInjection(question: string): boolean {
  return OVERRIDE_PATTERNS.some((p) => p.test(question));
}

// Secrets and personal data that must never appear in an answer, whatever the
// model was tricked into writing.
const SECRET_PATTERNS: RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /\b(sk|hf|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/g, // API keys
  /\$argon2(id|i|d)\$[^\s]*/g, // password hashes
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\b[A-Z][A-Z0-9_]{2,}\s*=\s*\S{6,}/g, // KEY=value lines from env files
  /postgres(ql)?:\/\/\S+/gi, // connection strings
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // email addresses
];

// Applied to every answer. Output is shown as plain text, but links and images
// are removed here too so nothing can be exfiltrated through a rendered URL.
export function filterOutput(text: string, maxLength = 2500): string {
  // Emoji keep their joiners here: answers are only displayed.
  let out = normalizeText(text.replace(LINE_BREAKS, '\n')).replace(INVISIBLE, (c) =>
    c === '\u200D' || c === '\uFE0F' ? c : '',
  );
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, ''); // markdown images
  out = out.replace(/\[([^\]]+)\]\(([^)]*)\)/g, (_m, label: string, href: string) =>
    href.startsWith('/courses/') ? `${label} (${href})` : label,
  ); // markdown links: keep the label, keep only our own course paths
  out = out.replace(/<\/?[a-z][^>]*>/gi, ''); // HTML tags
  out = out.replace(/\bhttps?:\/\/\S+/gi, '[liên kết đã bị ẩn]'); // external URLs
  for (const p of SECRET_PATTERNS) out = out.replace(p, '[đã ẩn]');
  return out.trim().slice(0, maxLength);
}
