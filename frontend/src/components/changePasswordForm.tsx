import { useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { changePassword } from "../services/auth";
import { PASSWORD_REGEX, PASSWORD_RULES } from "../lib/password-policy";

const field = "h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-500";

// Account page: change the password while logged in. The API signs out every
// other session of this account; this one stays logged in.
export default function ChangePasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const valid = current.length > 0 && PASSWORD_REGEX.test(next) && next === confirm;

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      setMessage("Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="flex items-center gap-2 font-bold text-slate-900">
        <KeyRound size={18} /> Đổi mật khẩu
      </h2>
      <form onSubmit={onSubmit} className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">
          Mật khẩu hiện tại
          <input type="password" required maxLength={64} autoComplete="current-password" value={current}
            onChange={(e) => setCurrent(e.target.value)} className={`${field} mt-1`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Mật khẩu mới
          <input type="password" required maxLength={32} autoComplete="new-password" value={next}
            onChange={(e) => setNext(e.target.value)} className={`${field} mt-1`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Nhập lại mật khẩu mới
          <input type="password" required maxLength={32} autoComplete="new-password" value={confirm}
            onChange={(e) => setConfirm(e.target.value)} className={`${field} mt-1`} />
        </label>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs sm:col-span-3">
          {PASSWORD_RULES.map((r) => (
            <li key={r.label} className={r.test(next) ? "text-emerald-700" : "text-slate-400"}>
              {r.test(next) ? "✓" : "•"} {r.label}
            </li>
          ))}
          {confirm && next !== confirm && <li className="text-red-600">Hai mật khẩu mới chưa khớp</li>}
        </ul>
        <div className="sm:col-span-3">
          <button type="submit" disabled={busy || !valid}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? "Đang lưu…" : "Đổi mật khẩu"}
          </button>
          {message && <span className="ml-3 text-sm text-emerald-700">{message}</span>}
          {error && <span role="alert" className="ml-3 text-sm text-red-600">{error}</span>}
        </div>
      </form>
    </section>
  );
}
