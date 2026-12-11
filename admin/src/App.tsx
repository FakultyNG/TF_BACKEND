import { Component, ErrorInfo, FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import {
  Bell, ChevronDown, LayoutDashboard, LogOut, Menu, MessageCircle,
  ReceiptText, ScanFace, ShieldCheck, Users, X, Gift
} from "lucide-react";
import { api, authStore, displayName } from "./api";
import type { Admin } from "./types";
import DashboardPage from "./pages/DashboardPage";
import UsersPage from "./pages/UsersPage";
import TransactionsPage from "./pages/TransactionsPage";
import SupportPage from "./pages/SupportPage";
import NotificationsPage from "./pages/NotificationsPage";
import TeamPage from "./pages/TeamPage";
import KycSettingsPage from "./pages/KycSettingsPage";
import DailyBreadPage from "./pages/DailyBreadPage";

type Section = "dashboard" | "users" | "transactions" | "support" | "notifications" | "kyc-settings" | "team" | "daily-bread";

const sections: Section[] = ["dashboard", "users", "transactions", "support", "notifications", "kyc-settings", "team", "daily-bread"];

const sectionFromHash = (): Section => {
  const value = location.hash.slice(1) as Section;
  return sections.includes(value) ? value : "dashboard";
};

export default function App() {
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [checking, setChecking] = useState(Boolean(authStore.get()));

  useEffect(() => {
    if (!authStore.get()) return;
    api<Admin>("/admin/auth/me")
      .then(setAdmin)
      .catch(() => authStore.clear())
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const handleExpiredSession = () => setAdmin(null);
    window.addEventListener("transfa-admin-auth-expired", handleExpiredSession);
    return () => window.removeEventListener("transfa-admin-auth-expired", handleExpiredSession);
  }, []);

  if (checking) return <Splash />;
  if (!admin) return <Login onLogin={setAdmin} />;
  return <Shell admin={admin} onLogout={() => { authStore.clear(); setAdmin(null); }} />;
}

function Splash() {
  return <div className="splash"><Brand /><span className="spinner" /></div>;
}

function Login({ onLogin }: { onLogin: (admin: Admin) => void }) {
  const [phoneNumber, setPhoneNumber] = useState("");
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const result = await api<{ accessToken: string; admin: Admin }>("/admin/auth/login", {
        method: "POST", body: JSON.stringify({ phoneNumber, passcode })
      });
      authStore.set(result.accessToken);
      onLogin(result.admin);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally { setBusy(false); }
  }

  return (
    <main className="login-page">
      <section className="login-story">
        <div className="orb orb-one" /><div className="orb orb-two" />
        <Brand inverse />
        <div className="login-copy">
          <span className="eyebrow light">TRANSFA OPERATIONS</span>
          <h1>Money moves.<br />You stay in control.</h1>
          <p>A secure home for customer care, compliance and every transaction in between.</p>
        </div>
        <div className="signal-card"><span className="signal-dot" /><div><strong>Live operations</strong><small>Connected to your Railway backend</small></div></div>
      </section>
      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <span className="eyebrow">ADMIN ACCESS</span>
          <h2>Welcome back</h2>
          <p className="muted">Only Authorized Users allowed beyond this point</p>
          <label>Phone number<input autoComplete="username" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="234 800 000 0000" required /></label>
          <label>5-digit passcode<input type="password" inputMode="numeric" maxLength={5} pattern="[0-9]{5}" autoComplete="current-password" value={passcode} onChange={(e) => setPasscode(e.target.value.replace(/\D/g, ""))} placeholder="•••••" required /></label>
          {error && <div className="error-banner">{error}</div>}
          <button className="primary-button" disabled={busy}>{busy ? <><span className="button-spinner" /> Signing in</> : "Open dashboard"}</button>
          <p className="security-note"><ShieldCheck size={16} /> Access is logged and permission controlled.</p>
        </form>
      </section>
    </main>
  );
}

function Shell({ admin, onLogout }: { admin: Admin; onLogout: () => void }) {
  const [section, setSection] = useState<Section>(sectionFromHash);
  const [mobileNav, setMobileNav] = useState(false);
  const [supportUnread, setSupportUnread] = useState(0);
  const permissions = admin.permissions ?? [];
  const can = (permission: string) => admin.role === "SUPER_ADMIN" || permissions.includes(permission);
  const items = useMemo(() => [
    { id: "dashboard" as Section, label: "Overview", icon: LayoutDashboard, permission: "dashboard.view" },
    { id: "users" as Section, label: "Customers", icon: Users, permission: "users.view" },
    { id: "transactions" as Section, label: "Transactions", icon: ReceiptText, permission: "transactions.view" },
    { id: "support" as Section, label: "Messages", icon: MessageCircle, permission: "support.view" },
    { id: "notifications" as Section, label: "Broadcasts", icon: Bell, permission: "notifications.view" },
    { id: "daily-bread" as Section, label: "Daily Bread", icon: Gift, permission: "daily_bread.view" },
    { id: "kyc-settings" as Section, label: "KYC settings", icon: ScanFace, permission: "kyc.manage" },
    { id: "team" as Section, label: "Admin team", icon: ShieldCheck, permission: "admins.manage" }
  ].filter((item) => can(item.permission)), [admin.role, permissions.join("|")]);

  useEffect(() => {
    const listener = () => setSection(sectionFromHash());
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);

  useEffect(() => {
    if (items.some((item) => item.id === section) || !items[0]) return;
    setSection(items[0].id);
    if (location.hash !== `#${items[0].id}`) location.hash = items[0].id;
  }, [items, section]);

  useEffect(() => {
    if (!can("support.view")) return;
    const loadUnread = () => api<{ count: number }>("/admin/support/tickets/conversations/unread-count")
      .then((result) => setSupportUnread(result.count))
      .catch(() => undefined);
    void loadUnread();
    const id = window.setInterval(loadUnread, 15000);
    return () => window.clearInterval(id);
  }, [admin.role, permissions.join("|")]);

  const navigate = (next: Section) => {
    setMobileNav(false);
    if (section === next) return;
    setSection(next);
    if (location.hash !== `#${next}`) location.hash = next;
  };
  const renderPage = (): ReactNode => {
    switch (section) {
      case "users": return <UsersPage canManage={can("users.manage")} canManageKyc={can("kyc.manage")} canDelete={admin.role === "SUPER_ADMIN"} />;
      case "transactions": return <TransactionsPage />;
      case "support": return <SupportPage canReply={can("support.reply")} onUnreadCountChange={setSupportUnread} />;
      case "notifications": return <NotificationsPage canSend={can("notifications.send")} />;
      case "kyc-settings": return <KycSettingsPage />;
      case "team": return <TeamPage />;
      case "daily-bread": return <DailyBreadPage canManage={can("daily_bread.manage")} />;
      case "dashboard":
      default: return <DashboardPage />;
    }
  };
  const title = items.find((item) => item.id === section)?.label ?? "Overview";
  const profile = admin.profile ?? { firstName: admin.firstName, lastName: admin.lastName };

  return (
    <div className="app-shell">
      {mobileNav && <button className="nav-scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="sidebar-top"><Brand /><button className="icon-button mobile-only" onClick={() => setMobileNav(false)}><X size={20} /></button></div>
        <nav>{items.map(({ id, label, icon: Icon }) => <button key={id} className={section === id ? "active" : ""} onClick={() => navigate(id)}><Icon size={19} /><span>{label}</span>{id === "support" && supportUnread > 0 && <i aria-label={`${supportUnread} unread messages`} />}</button>)}</nav>
        <div className="sidebar-foot">
          <div className="mini-avatar">{(profile?.firstName?.[0] || "A").toUpperCase()}</div>
          <div><strong>{displayName(profile, "Transfa Admin")}</strong><small>{admin.role.replace("_", " ")}</small></div>
          <button onClick={onLogout} title="Sign out"><LogOut size={18} /></button>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <button className="icon-button mobile-only" onClick={() => setMobileNav(true)}><Menu size={22} /></button>
          <div><span className="eyebrow">OPERATIONS</span><h1>{title}</h1></div>
          <div className="top-actions"><span className="live-pill"><i /> Live</span><button className="profile-chip"><span>{(profile?.firstName?.[0] || "A").toUpperCase()}</span><ChevronDown size={15} /></button></div>
        </header>
        <div className="page-content"><PageBoundary key={section}>{renderPage()}</PageBoundary></div>
      </main>
    </div>
  );
}

class PageBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Admin page failed to render", error, info);
  }

  render() {
    if (this.state.hasError) {
      return <div className="empty-state"><strong>We couldn’t load this page.</strong><p>Try opening it again from the menu.</p><button className="secondary-button" onClick={() => this.setState({ hasError: false })}>Try again</button></div>;
    }
    return this.props.children;
  }
}

export function Brand({ inverse = false }: { inverse?: boolean }) {
  return <div className={`brand ${inverse ? "inverse" : ""}`}><span className="brand-mark"><img src={`${import.meta.env.BASE_URL}transfa-logo.png`} alt="" aria-hidden="true" /></span><strong>Transfa</strong><small>admin</small></div>;
}
