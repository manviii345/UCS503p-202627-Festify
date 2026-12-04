import { useState } from 'react';

interface Props { isOpen: boolean; onClose: () => void; }

export default function CreateUserModal({ isOpen, onClose }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'STUDENT'>('ADMIN');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!isOpen) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!/^[A-Za-z0-9_.-]{3,40}$/.test(username.trim())) {
      setMsg({ ok: false, text: 'Username: 3-40 characters, letters, numbers, . _ -' });
      return;
    }
    if (password.length < 8) {
      setMsg({ ok: false, text: 'Password must be at least 8 characters' });
      return;
    }
    setBusy(true);
    try {
      const token = localStorage.getItem('festify_token');
      const res = await fetch('/api/auth/admin/create-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username: username.trim(), password, role }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsg({ ok: true, text: `Created ${data.role} account "${data.username}"` });
        setUsername('');
        setPassword('');
      } else {
        setMsg({ ok: false, text: data.error || 'Failed to create account' });
      }
    } catch {
      setMsg({ ok: false, text: 'Network error' });
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full p-2.5 bg-[#EFE8D8] border-2 border-[#1A1A1A] rounded-xl text-xs font-semibold focus:outline-none focus:border-[#F06E38]';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} className="bg-[#FAF6EC] border-2 border-[#1A1A1A] rounded-2xl p-6 w-full max-w-sm space-y-3 shadow-[4px_4px_0px_#1A1A1A]">
        <h3 className="text-lg font-black text-[#1A1A1A]">Create account</h3>
        <input className={field} placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        <input className={field} placeholder="Password (min 8 characters)" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        <select className={field} value={role} onChange={(e) => setRole(e.target.value as 'ADMIN' | 'STUDENT')}>
          <option value="ADMIN">Admin</option>
          <option value="STUDENT">Student</option>
        </select>
        {msg && <p className={`text-xs font-bold ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-bold border-2 border-[#1A1A1A] rounded-xl">Close</button>
          <button type="submit" disabled={busy} className="px-4 py-2 bg-[#F4C430] text-xs font-bold rounded-xl border-2 border-[#1A1A1A] shadow-[3px_3px_0px_#1A1A1A]">Create</button>
        </div>
      </form>
    </div>
  );
}
