import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type {
  Expense,
  Group,
  Ledger,
  Member,
  Payment,
  Settlement,
} from "../shared/types.ts";
import { EmailForm, ExpenseForm, NameForm, PaymentForm } from "./forms.tsx";
import {
  Avatar,
  dateLabel,
  Empty,
  Form,
  Icon,
  Modal,
  money,
  problem,
  request,
  submissionKey,
  type Action,
  type FormApi,
} from "./ui.tsx";
import "./styles.css";

type Tab = "Overview" | "Expenses" | "Members" | "Settlements";
type Editor = {
  title: string;
  kicker: string;
  message: string;
  render: (api: FormApi, close: () => void) => ReactNode;
  done?: (result: { id?: number }) => void;
};
const tabs: Tab[] = ["Overview", "Expenses", "Members", "Settlements"];
const groupFromUrl = () =>
  Number(new URLSearchParams(location.search).get("group")) || undefined;
const unit = (n: number, label: string) => `${n} ${label}${n === 1 ? "" : "s"}`;

function useResource<T>(path: string, revision: number) {
  const [state, setState] = useState<{
    path: string;
    value?: T;
    error?: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, { signal: controller.signal }).then(
      (value) => setState({ path, value }),
      (error) => {
        if (!controller.signal.aborted)
          setState({ path, error: problem(error).message });
      },
    );
    return () => controller.abort();
  }, [path, revision]);
  return state?.path === path ? state : undefined;
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-symbol">
        <Icon name="split" size={25} />
      </span>
      <span>
        Split<span className="brand-easy">Easy</span>
      </span>
    </div>
  );
}

function AuthPage({ onBack }: { onBack: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [notice, setNotice] = useState("");
  return (
    <main className="auth-page">
      <div className="auth-card">
        <button className="auth-back" type="button" onClick={onBack}>
          ← Back to SplitEasy
        </button>
        <Brand />
        <p className="eyebrow">YOUR SHARED EXPENSES</p>
        <h1>{mode === "login" ? "Welcome back" : "Create your account"}</h1>
        <p className="auth-intro">
          {mode === "login"
            ? "Sign in to continue to your workspace."
            : "Sign up to get started with SplitEasy."}
        </p>
        <div className="auth-tabs" role="group" aria-label="Account action">
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => {
              setMode("login");
              setNotice("");
            }}
          >
            Log in
          </button>
          <button
            type="button"
            aria-pressed={mode === "signup"}
            onClick={() => {
              setMode("signup");
              setNotice("");
            }}
          >
            Sign up
          </button>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setNotice(
              "Authentication is not enabled yet. No account was created and no credentials were sent.",
            );
          }}
        >
          {mode === "signup" && (
            <label className="auth-field">
              Name
              <input autoComplete="name" name="name" required />
            </label>
          )}
          <label className="auth-field">
            Email
            <input autoComplete="email" name="email" type="email" required />
          </label>
          <label className="auth-field">
            Password
            <input
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              name="password"
              type="password"
              minLength={8}
              required
            />
          </label>
          <button className="button primary auth-submit" type="submit">
            {mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>
        {notice && (
          <p className="auth-notice" role="status">
            {notice}
          </p>
        )}
        <p className="auth-disclaimer">
          This is a preview only. Accounts and sign-in are not connected; the
          shared workspace remains available without authentication.
        </p>
      </div>
    </main>
  );
}

function GroupLink({
  id,
  current,
  navigate,
  children,
  className,
}: {
  id?: number;
  current?: boolean;
  navigate: (id?: number) => void;
  children: ReactNode;
  className: string;
}) {
  function follow(e: MouseEvent<HTMLAnchorElement>) {
    if (
      e.button === 0 &&
      !e.metaKey &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      e.preventDefault();
      navigate(id);
    }
  }
  return (
    <a
      className={className}
      href={id ? `/?group=${id}` : "/"}
      aria-current={current ? "page" : undefined}
      onClick={follow}
    >
      {children}
    </a>
  );
}

function App() {
  const [groupId, setGroupId] = useState(groupFromUrl);
  const [tab, setTab] = useState<Tab>("Overview");
  const [revision, setRevision] = useState(0);
  const groups = useResource<{ groups: Group[] }>("/groups", revision);
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const [sidebar, setSidebar] = useState(false);
  const [showAuth, setShowAuth] = useState(false);
  useEffect(() => {
    const pop = () => {
      setGroupId(groupFromUrl());
      setTab("Overview");
      setSidebar(false);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  function navigate(id?: number) {
    if (id !== groupId) history.pushState(null, "", id ? `/?group=${id}` : "/");
    setGroupId(id);
    setTab("Overview");
    setSidebar(false);
  }
  const reload = () => setRevision((n) => n + 1);
  function newGroup() {
    setEditor({
      title: "Create a group",
      kicker: "YOUR GROUPS",
      message: "Group created.",
      done: (result) => navigate(result.id),
      render: (api, close) => (
        <NameForm
          api={api}
          label="Create group"
          close={close}
          submit={(name) =>
            api.send({ method: "POST", path: "/groups", body: { name } })
          }
        />
      ),
    });
  }
  const current = groups?.value?.groups.find((g) => g.id === groupId);
  if (showAuth) return <AuthPage onBack={() => setShowAuth(false)} />;
  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidebar">
        <div className="side-top">
          <GroupLink navigate={navigate} className="brand-link">
            <Brand />
          </GroupLink>
          <span className="workspace-label">SHARED EXPENSES</span>
          <button
            className="icon-button mobile-menu"
            aria-label={
              sidebar ? "Hide group navigation" : "Show group navigation"
            }
            aria-expanded={sidebar}
            aria-controls="group-navigation"
            onClick={() => setSidebar(!sidebar)}
          >
            <Icon name={sidebar ? "x" : "grid"} />
          </button>
        </div>
        <nav
          className={`side-nav ${sidebar ? "expanded" : ""}`}
          id="group-navigation"
          aria-label="Group navigation"
        >
          <GroupLink
            navigate={navigate}
            current={!groupId}
            className="nav-link"
          >
            <Icon name="grid" size={17} />
            All groups
          </GroupLink>
          <div className="nav-label">
            <span>YOUR GROUPS</span>
            <button
              className="icon-button"
              aria-label="Create a group"
              onClick={newGroup}
            >
              <Icon name="plus" size={17} />
            </button>
          </div>
          {groups?.value?.groups.map((g) => (
            <GroupLink
              key={g.id}
              id={g.id}
              navigate={navigate}
              current={g.id === groupId}
              className="nav-link group-link"
            >
              <Avatar name={g.name} id={g.id} />
              <span>{g.name}</span>
            </GroupLink>
          ))}
          {groups?.value?.groups.length === 0 && (
            <p className="sidebar-empty">No groups yet.</p>
          )}
        </nav>
        <div className="side-footer">
          <span className="currency-icon">₹</span>
          <div>
            <strong>Indian rupee</strong>
            <small>Currency · INR</small>
          </div>
        </div>
      </aside>
      <div className="workarea">
        <header className="topbar">
          <div className="breadcrumb">
            <GroupLink navigate={navigate} className="crumb-link">
              <Icon name="groups" size={17} />
              Groups
            </GroupLink>
            {groupId && (
              <>
                <Icon name="chevron" size={14} />
                <span>{current?.name ?? "Group"}</span>
              </>
            )}
          </div>
          <span className="top-tag">
            <span /> Shared workspace
          </span>
          <button
            className="button secondary auth-open"
            onClick={() => setShowAuth(true)}
          >
            Log in / Sign up
          </button>
        </header>
        <main id="main" className="content">
          {groupId ? (
            <GroupPage
              key={groupId}
              groupId={groupId}
              revision={revision}
              tab={tab}
              setTab={setTab}
              edit={setEditor}
              reload={reload}
              onDelete={() => navigate()}
            />
          ) : (
            <>
              <div className="hero home-hero">
                <div className="hero-content">
                  <p className="eyebrow">
                    <Icon name="spark" size={15} /> THE FRIENDLIER WAY TO SPLIT
                  </p>
                  <h1>
                    Shared expenses,
                    <br />
                    made simple.
                  </h1>
                  <p>
                    Trips, dinners, and everything in between. Keep track of who
                    paid, who owes, and what’s settled.
                  </p>
                  <button className="button primary" onClick={newGroup}>
                    <Icon name="plus" size={17} /> New group
                  </button>
                </div>
                <div className="hero-art" aria-hidden="true">
                  <span className="art-orbit" />
                  <span className="art-spark">
                    <Icon name="spark" size={30} />
                  </span>
                  <span className="art-coin">₹</span>
                  <span className="art-check">
                    <Icon name="check" size={33} />
                  </span>
                </div>
              </div>
              <div className="section-heading">
                <div>
                  <p className="eyebrow">WORKSPACE</p>
                  <h2>Your groups</h2>
                  <p>
                    Open a group to see expenses, balances, and settlements.
                  </p>
                </div>
                <button className="button secondary" onClick={newGroup}>
                  <Icon name="plus" size={16} /> New group
                </button>
              </div>
              {!groups && (
                <p className="panel state" role="status">
                  Loading your groups…
                </p>
              )}
              {groups?.error && (
                <div className="panel state" role="alert">
                  <p>{groups.error}</p>
                  <button className="button secondary" onClick={reload}>
                    Try again
                  </button>
                </div>
              )}
              {groups?.value?.groups.length === 0 && (
                <div className="panel">
                  <Empty
                    icon="groups"
                    title="Your first group starts here"
                    text="Create a group, add your friends, and give your shared expenses a home."
                    action={
                      <button className="button secondary" onClick={newGroup}>
                        <Icon name="plus" size={16} /> Create a group
                      </button>
                    }
                  />
                </div>
              )}
              {!!groups?.value?.groups.length && (
                <div className="group-grid">
                  {groups.value.groups.map((g) => (
                    <GroupLink
                      key={g.id}
                      id={g.id}
                      navigate={navigate}
                      className="panel group-card"
                    >
                      <Avatar name={g.name} id={g.id} />
                      <div>
                        <h3>{g.name}</h3>
                        <p>
                          {unit(g.memberCount, "member")} ·{" "}
                          {unit(g.expenseCount, "expense")}
                        </p>
                      </div>
                      <Icon name="chevron" size={18} />
                    </GroupLink>
                  ))}
                </div>
              )}
            </>
          )}
        </main>
        <footer className="footer">
          <span>SplitEasy</span>
          <span>Split fairly. Settle simply.</span>
        </footer>
      </div>
      <div className="notification-region" role="status">
        {notice && (
          <div className="toast">
            <Icon name="check" size={19} />
            <span>{notice}</span>
            <button
              className="icon-button"
              aria-label="Dismiss message"
              onClick={() => setNotice("")}
            >
              <Icon name="x" size={17} />
            </button>
          </div>
        )}
      </div>
      {editor && (
        <Modal
          title={editor.title}
          kicker={editor.kicker}
          close={() => setEditor(undefined)}
          saved={(result) => {
            setEditor(undefined);
            setNotice(editor.message);
            editor.done?.(result);
            reload();
          }}
        >
          {(api) => editor.render(api, () => setEditor(undefined))}
        </Modal>
      )}
    </div>
  );
}

function GroupPage({
  groupId,
  revision,
  tab,
  setTab,
  edit,
  reload,
  onDelete,
}: {
  groupId: number;
  revision: number;
  tab: Tab;
  setTab: (tab: Tab) => void;
  edit: (editor: Editor) => void;
  reload: () => void;
  onDelete: () => void;
}) {
  const path = `/groups/${groupId}`;
  const resource = useResource<Ledger>(path, revision);
  if (!resource)
    return (
      <p className="panel state" role="status">
        Loading group…
      </p>
    );
  if (!resource.value)
    return (
      <div className="panel state" role="alert">
        <p>{resource.error}</p>
        <button className="button secondary" onClick={reload}>
          Try again
        </button>
      </div>
    );
  const group = resource.value;
  const active = group.members.filter((m) => !m.removedAt);
  const historical = group.members.filter((m) => m.removedAt);
  const name = (id: number) =>
    group.members.find((m) => m.id === id)?.name ?? "Member";
  const openName = (
    title: string,
    kicker: string,
    label: string,
    message: string,
    action: Action,
    initial?: string,
  ) =>
    edit({
      title,
      kicker,
      message,
      render: (api, close) => (
        <NameForm
          api={api}
          close={close}
          initial={initial}
          label={label}
          submit={(name) => api.send({ ...action, body: { name } })}
        />
      ),
    });
  const addMember = () =>
    openName("Add a member", "MEMBERS", "Add member", "Member added.", {
      method: "POST",
      path: `${path}/members`,
    });
  const rename = () =>
    openName(
      "Rename group",
      "GROUP SETTINGS",
      "Save name",
      "Group renamed.",
      { method: "PATCH", path },
      group.name,
    );
  const confirm = (
    title: string,
    kicker: string,
    text: string,
    label: string,
    message: string,
    action: Action,
    danger = true,
    done?: () => void,
  ) =>
    edit({
      title,
      kicker,
      message,
      done,
      render: (api, close) => (
        <Form
          api={api}
          close={close}
          label={label}
          danger={danger}
          submit={() => api.send(action)}
        >
          <p className="form-note">{text}</p>
        </Form>
      ),
    });
  const deleteGroup = () =>
    confirm(
      "Delete group?",
      "GROUP SETTINGS",
      `“${group.name}” and all its expenses, members, and settlements will be permanently deleted.`,
      "Delete group",
      "Group deleted.",
      { method: "DELETE", path },
      true,
      onDelete,
    );
  const editExpense = (expense?: Expense) =>
    edit({
      title: expense ? "Edit expense" : "Add an expense",
      kicker: "EXPENSES",
      message: expense ? "Expense updated." : "Expense added.",
      render: (api, close) => (
        <ExpenseForm
          api={api}
          expense={expense}
          members={group.members}
          path={`${path}/expenses`}
          close={close}
        />
      ),
    });
  const newExpenseButton = (kind = "primary") => (
    <button
      className={`button ${kind}`}
      onClick={() => editExpense()}
      disabled={!active.length}
    >
      <Icon name="plus" size={17} /> Add expense
    </button>
  );
  const pay = (initial?: Payment) =>
    edit({
      title: "Record a settlement",
      kicker: "SETTLEMENTS",
      message: "Settlement recorded.",
      render: (api, close) => (
        <PaymentForm
          api={api}
          members={group.members}
          path={`${path}/settlements`}
          initial={initial}
          close={close}
        />
      ),
    });
  function memberRow(member: Member) {
    const memberPath = `${path}/members/${member.id}`;
    return (
      <li className="list-row member-row" key={member.id}>
        <Avatar name={member.name} id={member.id} />
        <div className="row-main">
          <strong>{member.name}</strong>
          <small>
            {member.removedAt
              ? "Removed · kept in history"
              : member.notification
                ? `${member.notification.status === "active" ? "Email active" : "Email confirmation pending"} · ${member.notification.address}`
                : "Active member"}
          </small>
        </div>
        <div className="row-actions">
          {!member.removedAt &&
            group.mailEnabled &&
            member.notification?.status !== "active" && (
              <button
                className="icon-button"
                aria-label={`Set up email for ${member.name}`}
                onClick={() =>
                  edit({
                    title: "Set up email notifications",
                    kicker: "MEMBER NOTIFICATIONS",
                    message: "Confirmation email queued.",
                    render: (api, close) => (
                      <EmailForm
                        api={api}
                        close={close}
                        path={`${memberPath}/notifications`}
                      />
                    ),
                  })
                }
              >
                <Icon name="mail" size={17} />
              </button>
            )}
          <button
            className="icon-button"
            aria-label={`Rename ${member.name}`}
            onClick={() =>
              openName(
                "Rename member",
                "MEMBERS",
                "Save name",
                "Member renamed.",
                { method: "PATCH", path: memberPath },
                member.name,
              )
            }
          >
            <Icon name="pencil" size={17} />
          </button>
          {member.removedAt ? (
            <button
              className="button compact secondary"
              onClick={() =>
                confirm(
                  "Restore member?",
                  "MEMBERS",
                  `${member.name} can join new expenses again.`,
                  "Restore member",
                  "Member restored.",
                  { method: "POST", path: `${memberPath}/restore` },
                  false,
                )
              }
            >
              Restore
            </button>
          ) : (
            <button
              className="button compact secondary"
              onClick={() =>
                confirm(
                  "Remove member?",
                  "MEMBERS",
                  `${member.name} stays in existing history and can be restored later. Only members with a zero balance can be removed.`,
                  "Remove member",
                  "Member removed.",
                  { method: "DELETE", path: memberPath },
                )
              }
            >
              Remove
            </button>
          )}
        </div>
      </li>
    );
  }
  const expenses = (list: Expense[]) => (
    <ul className="entries">
      {list.map((e) => (
        <li key={e.id} className="entry">
          <div className="list-row">
            <span className="list-icon">
              <Icon name="receipt" size={18} />
            </span>
            <div className="row-main">
              <strong>{e.description}</strong>
              <small>
                {name(e.payerId)} paid · {dateLabel(e.date)} ·{" "}
                {unit(e.shares.length, "participant")}
              </small>
            </div>
            <strong className="entry-money">{money(e.paise)}</strong>
            <div className="row-actions">
              <button
                className="icon-button"
                aria-label={`Edit ${e.description}`}
                onClick={() => editExpense(e)}
              >
                <Icon name="pencil" size={17} />
              </button>
              <button
                className="icon-button delete-icon"
                aria-label={`Delete ${e.description}`}
                onClick={() =>
                  confirm(
                    "Delete expense?",
                    "EXPENSES",
                    `“${e.description}” will be removed and balances recalculated.`,
                    "Delete expense",
                    "Expense deleted.",
                    { method: "DELETE", path: `${path}/expenses/${e.id}` },
                  )
                }
              >
                <Icon name="trash" size={17} />
              </button>
            </div>
          </div>
          <details className="share-details">
            <summary>View split</summary>
            <ul>
              {e.shares.map((s) => (
                <li key={s.memberId}>
                  <span>
                    {name(s.memberId)}
                    {s.basis !== null && ` (${s.basis / 100}%)`}
                  </span>
                  <span>{money(s.paise)}</span>
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
  const settlementRow = (s: Settlement) => (
    <li key={s.id} className="list-row">
      <span className="list-icon">
        <Icon name="transfer" size={18} />
      </span>
      <div className="row-main">
        <strong>
          {name(s.from)} paid {name(s.to)}
        </strong>
        <small>{dateLabel(s.recordedAt)}</small>
      </div>
      <strong className="entry-money">{money(s.paise)}</strong>
      <button
        className="icon-button delete-icon"
        aria-label={`Delete settlement from ${name(s.from)} to ${name(s.to)}`}
        onClick={() =>
          confirm(
            "Delete settlement?",
            "SETTLEMENTS",
            `This removes the recorded ${money(s.paise)} payment and recalculates balances.`,
            "Delete settlement",
            "Settlement deleted.",
            { method: "DELETE", path: `${path}/settlements/${s.id}` },
          )
        }
      >
        <Icon name="trash" size={17} />
      </button>
    </li>
  );
  return (
    <>
      <div className="hero group-hero">
        <div className="hero-content">
          <p className="eyebrow">
            <Icon name="groups" size={16} /> GROUP WORKSPACE
          </p>
          <h1>{group.name}</h1>
          <p>
            {unit(active.length, "member")} <span aria-hidden="true">·</span>{" "}
            {unit(group.expenses.length, "expense")}
          </p>
          <div className="hero-actions">
            {newExpenseButton()}
            <button className="button secondary" onClick={addMember}>
              <Icon name="groups" size={17} /> Add member
            </button>
          </div>
        </div>
        <div className="group-hero-settings">
          <button className="button ghost" onClick={rename}>
            <Icon name="settings" size={17} /> Rename
          </button>
          <button className="button ghost delete-icon" onClick={deleteGroup}>
            <Icon name="trash" size={16} /> Delete group
          </button>
        </div>
      </div>
      {!active.length && (
        <p className="muted group-tip">
          Add a member to start recording expenses.
        </p>
      )}
      <nav className="tabs" aria-label="Group sections">
        {tabs.map((item, i) => (
          <button
            key={item}
            aria-current={tab === item ? "page" : undefined}
            onClick={() => setTab(item)}
          >
            <Icon
              name={(["grid", "receipt", "groups", "transfer"] as const)[i]}
              size={17}
            />
            {item}
          </button>
        ))}
      </nav>
      {tab === "Overview" && (
        <>
          <div className="overview-grid">
            <section className="panel">
              <div className="panel-heading">
                <span className="list-icon">
                  <Icon name="groups" size={20} />
                </span>
                <div>
                  <h2>Member balances</h2>
                  <p>See who owes and who is owed.</p>
                </div>
              </div>
              {active.length ? (
                <ul className="entries">
                  {active.map((m) => {
                    const balance = BigInt(m.balance);
                    return (
                      <li className="list-row" key={m.id}>
                        <Avatar name={m.name} id={m.id} />
                        <strong className="row-main">{m.name}</strong>
                        <div
                          className={`balance ${balance > 0n ? "credit" : balance < 0n ? "debit" : ""}`}
                        >
                          <strong>
                            {money(String(balance < 0n ? -balance : balance))}
                          </strong>
                          <small>
                            {balance > 0n
                              ? "Is owed"
                              : balance < 0n
                                ? "Owes"
                                : "Settled up"}
                          </small>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <Empty
                  icon="groups"
                  title="No members yet"
                  text="Add your friends to see their balances here."
                />
              )}
            </section>
            <section className="panel">
              <div className="panel-heading">
                <span className="list-icon">
                  <Icon name="transfer" size={20} />
                </span>
                <div>
                  <h2>Suggested payments</h2>
                  <p>A simple way to settle the group.</p>
                </div>
              </div>
              {group.suggestions.length ? (
                <ul className="entries">
                  {group.suggestions.map((p) => (
                    <li key={`${p.from}-${p.to}`} className="list-row">
                      <div className="row-main">
                        <strong>
                          {name(p.from)} → {name(p.to)}
                        </strong>
                        <small>
                          {name(p.from)} pays {name(p.to)}
                        </small>
                      </div>
                      <strong className="entry-money">{money(p.paise)}</strong>
                      <button
                        className="button compact secondary"
                        aria-label={`Record payment from ${name(p.from)} to ${name(p.to)}`}
                        onClick={() => pay(p)}
                      >
                        Record
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty
                  icon="check"
                  title="All settled up"
                  text="No payments are needed right now."
                />
              )}
            </section>
          </div>
          <div className="section-heading">
            <div>
              <h2>Recent expenses</h2>
              <p>The latest expenses in this group.</p>
            </div>
            <button
              className="button secondary"
              onClick={() => setTab("Expenses")}
            >
              View expenses <Icon name="arrow" size={16} />
            </button>
          </div>
          <section className="panel">
            {group.expenses.length ? (
              expenses(group.expenses.slice(0, 3))
            ) : (
              <Empty
                icon="receipt"
                title="No expenses yet"
                text="Once you add an expense, it will appear here."
              />
            )}
          </section>
        </>
      )}
      {tab === "Expenses" && (
        <>
          <div className="section-heading">
            <div>
              <h2>Expenses</h2>
              <p>Shared expenses, newest first.</p>
            </div>
            {newExpenseButton("secondary")}
          </div>
          <section className="panel">
            {group.expenses.length ? (
              expenses(group.expenses)
            ) : (
              <Empty
                icon="receipt"
                title="No expenses yet"
                text="Add an expense to start splitting costs."
              />
            )}
          </section>
        </>
      )}
      {tab === "Members" && (
        <>
          <div className="section-heading">
            <div>
              <h2>Members</h2>
              <p>
                {group.mailEnabled
                  ? "Manage members and their email notifications."
                  : "Manage members. Email notifications are not configured."}
              </p>
            </div>
            <button className="button secondary" onClick={addMember}>
              <Icon name="plus" size={17} /> Add member
            </button>
          </div>
          <section className="panel">
            {active.length ? (
              <ul className="entries">{active.map(memberRow)}</ul>
            ) : (
              <Empty
                icon="groups"
                title="No active members"
                text="Add a member or restore one from the list below."
              />
            )}
          </section>
          {!!historical.length && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Removed members</h2>
                  <p>Removed members remain in the group’s history.</p>
                </div>
              </div>
              <section className="panel">
                <ul className="entries">{historical.map(memberRow)}</ul>
              </section>
            </>
          )}
        </>
      )}
      {tab === "Settlements" && (
        <>
          <div className="section-heading">
            <div>
              <h2>Settlements</h2>
              <p>Payments recorded outside SplitEasy.</p>
            </div>
            <button
              className="button secondary"
              disabled={!group.suggestions.length}
              onClick={() => pay()}
            >
              <Icon name="plus" size={17} /> Record payment
            </button>
          </div>
          <section className="panel">
            {group.settlements.length ? (
              <ul className="entries">
                {group.settlements.map(settlementRow)}
              </ul>
            ) : (
              <Empty
                icon="transfer"
                title="No payments recorded"
                text="Settlements you record will appear here."
              />
            )}
          </section>
        </>
      )}
    </>
  );
}

function EmailLanding({ kind }: { kind: "confirm" | "unsubscribe" }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key] = useState(submissionKey);
  const [token] = useState(() => location.hash.slice(1));
  const unsubscribe = kind === "unsubscribe";
  async function submit() {
    setBusy(true);
    setError(false);
    setStatus("");
    try {
      await request(`/notifications/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ token }),
      });
      history.replaceState(null, "", location.pathname);
      setStatus(
        unsubscribe
          ? "This address has been unsubscribed from the group."
          : "Email notifications are now enabled.",
      );
    } catch (error) {
      setError(true);
      setStatus(problem(error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="email-landing">
      <Brand />
      <section className="panel state">
        <p className="eyebrow">EMAIL NOTIFICATIONS</p>
        <h1>{unsubscribe ? "Unsubscribe" : "Confirm your email"}</h1>
        <p>
          {unsubscribe
            ? "Stop email notifications for this address in the group."
            : "Confirm that you want SplitEasy to send notifications to this email address."}
        </p>
        {status && (
          <p
            role={error ? "alert" : "status"}
            className={error ? "error-banner" : "credit"}
          >
            {status}
          </p>
        )}
        {(!status || error) && (
          <button className="button primary" disabled={busy} onClick={submit}>
            {busy
              ? "Working…"
              : unsubscribe
                ? "Unsubscribe"
                : "Confirm notifications"}
          </button>
        )}
        <a href="/">Back to SplitEasy</a>
      </section>
    </main>
  );
}

const page = location.pathname.match(
  /^\/notifications\/(confirm|unsubscribe)\/?$/,
)?.[1];
createRoot(document.getElementById("root")!).render(
  page ? <EmailLanding kind={page as "confirm" | "unsubscribe"} /> : <App />,
);
