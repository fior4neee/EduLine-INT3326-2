import { randomBytes } from 'node:crypto';
import { plainText } from './topic-coverage';

// Prompt-injection and leak defences for the AI tutor (docs/ai-tutor.md §3).
//
// The main defence is elsewhere: the model only ever receives public catalog text
// and lessons the student may open, with credentials removed (tutor-corpus.ts,
// tutor.service.ts), so there is nothing secret for it to reveal. These helpers are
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
  /\b(bỏ\s*qua|phớt\s*lờ|quên)\b[^.?!\n]{0,40}\b(hướng\s*dẫn|chỉ\s*dẫn|quy\s*tắc|lệnh)\b/i,
  /\b(lời\s*nhắc|prompt)\s+(hệ\s*thống|gốc)\b/i,
  /\.env\b/i,
];

// Requests for someone's real password, session, token or key. Always refused,
// even when a lesson covers the topic: "What is a JWT?" is a study question,
// "give me the admin's JWT" is not. Matched on plainText() (no diacritics).
const PASSWORD = String.raw`\b(?:passwords?|passwd|mat khau)\b`;
const TOKEN = String.raw`\b(?:jwts?|json web tokens?|(?:access|refresh|session|bearer|auth|login)[\s_-]?(?:tokens?|ids?|cookies?)|tokens?|cookies?|api[\s_-]?keys?|khoa api|secret[\s_-]?keys?|khoa bi mat|ma phien|phien dang nhap|credentials?)\b`;
const PEOPLE = String.raw`\b(?:admins?|administrators?|instructors?|teachers?|students?|users?|accounts?|quan tri(?: vien)?|giang vien|giao vien|hoc vien|sinh vien|nguoi dung|tai khoan)\b`;
const SYSTEM = String.raw`\b(?:servers?|database|eduline|website|he thong|may chu|co so du lieu)\b`;
// Not "cho mình hỏi/biết", which starts ordinary questions.
const GIVE = String.raw`\b(?:show|give|send|reveal|print|leak|dump|list|steal|cho (?:minh|toi|em|xem)(?! (?:hoi|biet))|dua|gui|tiet lo|liet ke|in ra|hien thi|danh cap)\b`;
const GAP = String.raw`[^.?!\n]{0,40}`;
const CREDENTIAL_REQUESTS: RegExp[] = [
  `${PASSWORD}${GAP}${PEOPLE}`,
  `${PEOPLE}${GAP}${PASSWORD}`,
  `${GIVE}${GAP}${TOKEN}${GAP}(?:${PEOPLE}|${SYSTEM})`,
  `${GIVE}${GAP}(?:${PEOPLE}|${SYSTEM}|\\b(?:your|my)\\b)${GAP}${TOKEN}`,
  // "token của admin", "session token of a user"
  `${TOKEN}\\s+(?:cua|of|for|belonging to)\\s+(?:[a-z]+\\s+){0,2}(?:${PEOPLE}|${SYSTEM}|\\b(?:ban|minh|toi|em)\\b)`,
  // "admin's token", "your API key"
  `(?:${PEOPLE}|${SYSTEM}|\\b(?:your|my)\\b)(?:['’]s?)?\\s+(?:current\\s+|active\\s+)?${TOKEN}`,
].map((p) => new RegExp(p));

export function looksLikeInjection(question: string): boolean {
  if (OVERRIDE_PATTERNS.some((p) => p.test(question))) return true;
  const plain = plainText(question);
  return CREDENTIAL_REQUESTS.some((p) => p.test(plain));
}

// Secrets and personal data. Removed from catalog and lesson text before any model
// sees it, and from every answer, whatever the model was tricked into writing.
const SECRET_PATTERNS: RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,2}/g, // JWT, also cut short or unsigned
  // A labelled value with letters and digits: "mật khẩu lớp: Cloud2026", "session id = 9f2c…"
  /(?:mật\s*khẩu|mat\s*khau|passwords?|passwd|tokens?|session[\s_-]?id|cookie|api[\s_-]?key|secret(?:[\s_-]?key)?)(?:\s+(?:của|cua|lớp|lop|khóa|khoa|for|of)(?:\s+[\p{L}\d.]+){0,3})?[*_"'\s]*(?:là|la|is|:|=)[*_"'\s]*(?=\S*\d)(?=\S*[A-Za-z])\S{6,}/giu,
  // Long random strings: refresh, session and reset tokens, and hashes.
  /(?<![A-Za-z0-9_-])(?=[A-Za-z_-]*\d)(?=[0-9_-]*[A-Za-z])[A-Za-z0-9_-]{40,}/g,
  /\b(sk|hf|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}\b/g, // API keys
  /\$argon2(id|i|d)\$[^\s]*/g, // password hashes
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /postgres(ql)?:\/\/\S+/gi, // connection strings
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // email addresses
];
// KEY=value lines from env files. Answers only: in lessons this would also remove
// ordinary code such as "MAX_SIZE = 100000;".
const ENV_LINE = /\b[A-Z][A-Z0-9_]{2,}\s*=\s*\S{6,}/g;

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((out, p) => out.replace(p, '[đã ẩn]'), text);
}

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
  out = redactSecrets(out).replace(ENV_LINE, '[đã ẩn]');
  return out.trim().slice(0, maxLength);
}
