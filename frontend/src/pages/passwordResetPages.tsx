import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, GraduationCap, MailCheck } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { forgotPassword, resetPassword } from "../services/auth";
import { PASSWORD_REGEX, PASSWORD_RULES } from "../lib/password-policy";

const field =
  "h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const button =
  "h-11 w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60";

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#dbeafe] via-[#eff6ff] to-[#e0e7ff] px-4 py-10">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-xl">
        <Link to="/" className="flex items-center gap-2 text-slate-900">
          <GraduationCap size={28} />
          <span className="text-xl font-extrabold">EduLine</span>
        </Link>
        <h1 className="mt-6 text-2xl font-extrabold text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        <div className="mt-6">{children}</div>
        <p className="mt-6 text-center text-sm text-slate-500">
          <Link to="/login" className="font-semibold text-blue-600 hover:underline">
            ← Quay lại đăng nhập
          </Link>
        </p>
      </div>
    </main>
  );
}

// "Quên mật khẩu?" on the login page. The answer never says whether the email
// has an account (backend sends the same 202 either way).
export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Quên mật khẩu" subtitle="Nhập email của tài khoản, chúng tôi sẽ gửi liên kết đặt lại mật khẩu.">
      {sent ? (
        <p className="flex gap-2 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">
          <MailCheck size={20} className="shrink-0" />
          Nếu email này có tài khoản EduLine, liên kết đặt lại mật khẩu đã được gửi. Hãy kiểm tra hộp thư (cả thư rác).
        </p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block text-sm font-semibold text-slate-700">
            Email
            <input type="email" required maxLength={254} autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} className={`${field} mt-1`} />
          </label>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button type="submit" disabled={busy} className={button}>
            {busy ? "Đang gửi…" : "Gửi liên kết"}
          </button>
        </form>
      )}
    </Shell>
  );
}

// The link in the email: /reset-password?token=…
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const valid = PASSWORD_REGEX.test(password) && password === confirm;

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      await resetPassword(token, password);
      setDone(true);
      setTimeout(() => navigate("/login", { replace: true }), 2500);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <Shell title="Liên kết không hợp lệ" subtitle="Liên kết đặt lại mật khẩu bị thiếu mã.">
        <Link to="/forgot-password" className="font-semibold text-blue-600 hover:underline">
          Yêu cầu liên kết mới
        </Link>
      </Shell>
    );
  }

  return (
    <Shell title="Đặt mật khẩu mới" subtitle="Sau khi đổi, các phiên đăng nhập khác của bạn sẽ bị đăng xuất.">
      {done ? (
        <p className="flex gap-2 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 size={20} className="shrink-0" /> Đã đổi mật khẩu. Đang chuyển tới trang đăng nhập…
        </p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block text-sm font-semibold text-slate-700">
            Mật khẩu mới
            <input type="password" required maxLength={32} autoComplete="new-password" value={password}
              onChange={(e) => setPassword(e.target.value)} className={`${field} mt-1`} />
          </label>
          <ul className="grid grid-cols-2 gap-1 text-xs">
            {PASSWORD_RULES.map((r) => (
              <li key={r.label} className={r.test(password) ? "text-emerald-700" : "text-slate-400"}>
                {r.test(password) ? "✓" : "•"} {r.label}
              </li>
            ))}
          </ul>
          <label className="block text-sm font-semibold text-slate-700">
            Nhập lại mật khẩu mới
            <input type="password" required maxLength={32} autoComplete="new-password" value={confirm}
              onChange={(e) => setConfirm(e.target.value)} className={`${field} mt-1`} />
          </label>
          {confirm && password !== confirm && <p className="text-xs text-red-600">Hai mật khẩu chưa khớp.</p>}
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}{" "}
              <Link to="/forgot-password" className="font-semibold underline">Gửi liên kết mới</Link>
            </p>
          )}
          <button type="submit" disabled={busy || !valid} className={button}>
            {busy ? "Đang lưu…" : "Đặt mật khẩu mới"}
          </button>
        </form>
      )}
    </Shell>
  );
}
