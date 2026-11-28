// Prompt-injection and leak defences for the AI tutor (docs/ai-tutor.md §3).
//
// The main defence is elsewhere: the model only ever receives public catalog text
// (tutor-corpus.ts), so there is nothing secret for it to reveal. These helpers are
// the second layer: clean untrusted text going in, refuse obvious override
// attempts, and filter what comes out.

// Zero-width, bidi-control and "tag" characters can hide instructions in text that
// looks harmless (e.g. ASCII smuggling with U+E0000–U+E007F).
const INVISIBLE = /[​-‏‪-‮⁠-⁯﻿\u{E0000}-\u{E007F}]/gu;
// C0/C1 control characters except tab and newline.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
// Chat-template and role markers that try to fake a new message or section.
const MARKERS =
  /<\|[^|]{0,40}\|>|<\/?\s*(system|assistant|user|developer|instructions?|tool|context|data)\b[^>]{0,40}>|\[\/?(INST|SYS|SYSTEM)\]|^\s*#{1,6}\s+|```+|~~~+/gim;

// Cleans text written by instructors (summaries, bios) or students (questions)
// before it is placed in the prompt as data.
export function sanitizeUntrusted(text: string | null | undefined, maxLength: number): string {
  if (!text) return '';
  return text
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(CONTROL, ' ')
    .replace(MARKERS, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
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
  let out = text.normalize('NFKC').replace(INVISIBLE, '').replace(CONTROL, ' ');
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, ''); // markdown images
  out = out.replace(/\[([^\]]+)\]\(([^)]*)\)/g, (_m, label: string, href: string) =>
    href.startsWith('/courses/') ? `${label} (${href})` : label,
  ); // markdown links: keep the label, keep only our own course paths
  out = out.replace(/<\/?[a-z][^>]*>/gi, ''); // HTML tags
  out = out.replace(/\bhttps?:\/\/\S+/gi, '[liên kết đã bị ẩn]'); // external URLs
  for (const p of SECRET_PATTERNS) out = out.replace(p, '[đã ẩn]');
  return out.trim().slice(0, maxLength);
}
