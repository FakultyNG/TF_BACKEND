import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, Gift, Package, ReceiptText, RefreshCw, Search, Wifi, XCircle } from "lucide-react";
import { api, displayName } from "../api";
import type { User } from "../types";

type GiftType = "grocery" | "cash" | "data" | "fees";
type GiftItem = { id: string; type: GiftType; status: string; title: string; subtitle?: string | null; description: string; createdAt: string; user?: { id: string; phoneNumber: string; profile?: User["profile"] | null } };
type Plan = { id: string; name: string; sizeMb: number; validityDays: number; network: string; provider: string };
type FormState = { title: string; amount: string; dataPlanId: string; freeTransactionCount: string; subtitle: string; description: string; audience: "specific_users" | "all_users"; userIds: string[] };

const emptyForm: FormState = { title: "", amount: "", dataPlanId: "", freeTransactionCount: "", subtitle: "", description: "", audience: "specific_users", userIds: [] };
const tabs: Array<{ id: GiftType; label: string; icon: typeof Gift }> = [
  { id: "grocery", label: "Grocery", icon: Package }, { id: "cash", label: "Cash", icon: Banknote },
  { id: "data", label: "Data", icon: Wifi }, { id: "fees", label: "Fees", icon: ReceiptText }
];

export default function DailyBreadPage({ canManage }: { canManage: boolean }) {
  const [type, setType] = useState<GiftType>("grocery");
  const [form, setForm] = useState<FormState>(emptyForm);
  const [users, setUsers] = useState<User[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [history, setHistory] = useState<GiftItem[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [gifts, customers, dataPlans] = await Promise.all([
        api<{ items: GiftItem[] }>("/admin/daily-bread?take=100"),
        api<User[]>("/admin/users?take=100"),
        api<{ plans: Plan[] }>("/admin/daily-bread/data-plans")
      ]);
      setHistory(gifts.items); setUsers(customers); setPlans(dataPlans.plans);
      setForm((current) => ({ ...current, dataPlanId: current.dataPlanId || dataPlans.plans[0]?.id || "" }));
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t load Daily Bread"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filteredUsers = useMemo(() => users.filter((user) => `${displayName(user.profile)} ${user.phoneNumber}`.toLowerCase().includes(userSearch.toLowerCase())), [users, userSearch]);
  const selectedCount = form.audience === "all_users" ? users.length : form.userIds.length;
  const update = (changes: Partial<FormState>) => setForm((current) => ({ ...current, ...changes }));
  const toggleUser = (id: string) => update({ userIds: form.userIds.includes(id) ? form.userIds.filter((item) => item !== id) : [...form.userIds, id] });

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy("submit"); setError(""); setSuccess("");
    if (form.audience === "specific_users" && !form.userIds.length) { setError("Select at least one active user."); setBusy(""); return; }
    const body: Record<string, unknown> = { subtitle: form.subtitle || undefined, description: form.description, audience: form.audience, userIds: form.audience === "specific_users" ? form.userIds : undefined };
    if (type === "grocery") body.title = form.title;
    if (type === "cash") body.amount = Number(form.amount);
    if (type === "data") body.dataPlanId = form.dataPlanId;
    if (type === "fees") body.freeTransactionCount = Number(form.freeTransactionCount);
    try {
      const result = await api<{ issued: number }>(`/admin/daily-bread/${type}`, { method: "POST", body: JSON.stringify(body) });
      setSuccess(`${result.issued.toLocaleString()} Daily Bread gift${result.issued === 1 ? "" : "s"} issued and notifications queued.`); setForm({ ...emptyForm, dataPlanId: plans[0]?.id || "" }); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Gift issuance failed"); }
    finally { setBusy(""); }
  }

  async function cancel(id: string) {
    if (!window.confirm("Cancel this Daily Bread gift?")) return;
    setBusy(`cancel:${id}`); setError("");
    try { await api(`/admin/daily-bread/${id}/cancel`, { method: "POST" }); await load(); setSuccess("Gift cancelled."); }
    catch (e) { setError(e instanceof Error ? e.message : "Cancellation failed"); }
    finally { setBusy(""); }
  }

  if (loading) return <div className="empty-state"><span className="spinner dark-spinner" /><p>Loading Daily Bread operations…</p></div>;
  return <div className="daily-bread-page">
    <div className="page-toolbar"><div><span className="eyebrow">DAILY BREAD</span><h2>Give a little. Change a lot.</h2><p className="muted">Issue free gifts, notify customers and track every delivery.</p></div><button className="secondary-button" onClick={() => void load()} disabled={Boolean(busy)}><RefreshCw size={16} /> Refresh</button></div>
    {error && <div className="error-banner daily-message">{error}</div>}{success && <div className="success-banner daily-message">{success}</div>}
    <div className="daily-bread-grid">
      <section className="panel daily-compose"><div className="daily-tabs">{tabs.map(({ id, label, icon: Icon }) => <button key={id} className={type === id ? "active" : ""} onClick={() => { setType(id); setError(""); }}><Icon size={17} /><span>{label}</span></button>)}</div>
        {canManage ? <form className="admin-form" onSubmit={submit}><div><span className="eyebrow">{type.toUpperCase()} GIFT</span><h3>Configure your gift</h3></div>
          {type === "grocery" && <label>Gift title<input value={form.title} onChange={(e) => update({ title: e.target.value })} placeholder="10 kg rice" required /></label>}
          {type === "cash" && <label>Cash amount<input type="number" min="1" step="1" value={form.amount} onChange={(e) => update({ amount: e.target.value })} placeholder="5000" required /></label>}
          {type === "data" && <label>Data plan<select value={form.dataPlanId} onChange={(e) => update({ dataPlanId: e.target.value })} required>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {plan.validityDays} days · {plan.provider}</option>)}</select></label>}
          {type === "fees" && <label>Free transactions<input type="number" min="1" step="1" value={form.freeTransactionCount} onChange={(e) => update({ freeTransactionCount: e.target.value })} placeholder="5" required /></label>}
          <label>Subtitle <small>Optional supporting line</small><input maxLength={500} value={form.subtitle} onChange={(e) => update({ subtitle: e.target.value })} placeholder="For another day to try again." /></label>
          <label>Message <small>This appears below the subtitle</small><textarea maxLength={5000} rows={4} value={form.description} onChange={(e) => update({ description: e.target.value })} placeholder="Keep using Transfa every day." required /></label>
          <fieldset><legend>Recipients</legend><div className="audience-toggle"><button type="button" className={form.audience === "specific_users" ? "active" : ""} onClick={() => update({ audience: "specific_users" })}>Selected users</button><button type="button" className={form.audience === "all_users" ? "active" : ""} onClick={() => update({ audience: "all_users" })}>All active users</button></div>{form.audience === "specific_users" && <><label className="search-box recipient-search"><Search size={16} /><input aria-label="Search recipients" placeholder="Search name or phone" value={userSearch} onChange={(e) => setUserSearch(e.target.value)} /></label><div className="recipient-list">{filteredUsers.map((user) => <label className="recipient-row" key={user.id}><input type="checkbox" checked={form.userIds.includes(user.id)} onChange={() => toggleUser(user.id)} /><span><strong>{displayName(user.profile)}</strong><small>{user.phoneNumber}</small></span></label>)}{!filteredUsers.length && <p className="helper">No active users found.</p>}</div></>}</fieldset>
          <div className="form-footer"><span className="muted">{selectedCount.toLocaleString()} recipient{selectedCount === 1 ? "" : "s"}</span><button className="primary-button fit" disabled={busy === "submit"}>{busy === "submit" ? <><span className="button-spinner" /> Issuing…</> : <><Gift size={17} /> Issue {type} gift</>}</button></div>
        </form> : <div className="notice">You can view Daily Bread operations, but your permissions do not allow issuing or cancelling gifts.</div>}
      </section>
      <section className="panel daily-history"><div className="panel-head"><div><span className="eyebrow">OPERATIONS LOG</span><h2>Issuance history</h2></div><span className="count-badge">{history.length} recent</span></div><div className="table-wrap"><table><thead><tr><th>Gift</th><th>Recipient</th><th>Status</th><th>Issued</th><th /></tr></thead><tbody>{history.map((item) => <tr key={item.id}><td><div className="gift-cell"><span className={`gift-icon gift-${item.type}`}>{item.type === "grocery" ? <Package size={15} /> : item.type === "cash" ? <Banknote size={15} /> : item.type === "data" ? <Wifi size={15} /> : <ReceiptText size={15} />}</span><div><strong>{item.title}</strong><small>{item.subtitle || item.description}</small></div></div></td><td>{item.user ? <><strong>{displayName(item.user.profile)}</strong><small className="block-muted">{item.user.phoneNumber}</small></> : "—"}</td><td><span className={`status status-${item.status}`}>{item.status.replaceAll("_", " ")}</span></td><td>{new Date(item.createdAt).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}</td><td>{canManage && !["cancelled", "delivered"].includes(item.status) && <button className="icon-danger" title="Cancel gift" disabled={busy === `cancel:${item.id}`} onClick={() => void cancel(item.id)}><XCircle size={17} /></button>}</td></tr>)}</tbody></table>{!history.length && <div className="table-empty">No Daily Bread gifts have been issued yet.</div>}</div></section>
    </div>
  </div>;
}
